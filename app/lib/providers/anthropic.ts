/**
 * Anthropic 原生协议适配器（/v1/messages）。
 *
 * 鉴权头 x-api-key + anthropic-version；浏览器直连需额外的 access 头。
 * 结构化抽取的头两档：tool use 可用，json_schema 不存在 → 直接落到提示约束。
 */

import { buildEndpoint } from './endpoint';
import { extractText } from './extract';
import { ProviderError } from './errors';
import { getJson, normalizeUsage, postJson, postStream, withRetry } from './http';
import { runDegradation, type StructuredAttempt } from './structured';
import type {
  CapabilityKey,
  CompletionRequest,
  CompletionResult,
  JSONSchema,
  LLMProvider,
  ProbeCapabilities,
  ProbeResult,
  ProviderConfig,
  StructuredRequest,
  StructuredResult,
  Usage,
} from './types';

const PROBE_SCHEMA: JSONSchema = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
};

interface AnthropicBlock {
  type?: string;
  text?: string;
  name?: string;
  input?: unknown;
}

interface AnthropicBody {
  content?: AnthropicBlock[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class AnthropicProvider implements LLMProvider {
  readonly protocol = 'anthropic' as const;

  constructor(readonly config: ProviderConfig) {}

  get id(): string {
    return this.config.id;
  }

  /* ---------------- 基础请求 ---------------- */

  private body(req: CompletionRequest, stream = false): Record<string, unknown> {
    const b: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxTokens ?? 1024,
      messages: req.messages,
    };
    if (req.system) b.system = req.system;
    if (req.temperature !== undefined) b.temperature = req.temperature;
    if (stream) b.stream = true;
    return b;
  }

  private opts(req?: { signal?: AbortSignal; extraHeaders?: Record<string, string> }) {
    return {
      timeoutMs: this.config.timeoutMs,
      signal: req?.signal,
      extraHeaders: { ...this.config.headers, ...(req?.extraHeaders ?? {}) },
      authStyle: this.config.authStyle,
    };
  }

  /** 发一次请求，拿到原始响应体（降级链各档共用） */
  private async post(
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<{ body: AnthropicBody; usage?: Usage }> {
    const res = await withRetry(
      () =>
        postJson(
          buildEndpoint(this.config.baseUrl, '/messages'),
          payload,
          'anthropic',
          this.config.apiKey,
          this.opts({ signal }),
        ),
      {
        maxRetries: this.config.maxRetries,
        baseDelayMs: this.config.retryBaseDelayMs,
        signal,
      },
    );
    return {
      body: (res.body ?? {}) as AnthropicBody,
      usage: normalizeUsage(res.body),
    };
  }

  private textOf(body: AnthropicBody): string {
    return extractText('anthropic', body).text;
  }

  /* ---------------- LLMProvider ---------------- */

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    const { body, usage } = await this.post(this.body(req), req.signal);
    const ex = extractText('anthropic', body);
    return {
      text: ex.text,
      usage,
      latencyMs: Date.now() - started,
      finishReason: ex.finishReason,
      reasoning: ex.reasoning || undefined,
      raw: body,
    };
  }

  async stream(
    req: CompletionRequest,
    onDelta: (text: string) => void,
  ): Promise<CompletionResult> {
    const started = Date.now();
    let text = '';
    let usage: Usage | undefined;

    await postStream(
      buildEndpoint(this.config.baseUrl, '/messages'),
      this.body(req, true),
      'anthropic',
      this.config.apiKey,
      (data) => {
        if (!data || data === '[DONE]') return;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(data) as Record<string, unknown>;
        } catch {
          return;
        }
        // content_block_delta → delta.text
        if (evt.type === 'content_block_delta') {
          const delta = evt.delta as { text?: string } | undefined;
          if (delta?.text) {
            text += delta.text;
            onDelta(delta.text);
          }
        }
        // message_delta → usage
        if (evt.type === 'message_delta' && evt.usage) {
          usage = normalizeUsage({ usage: evt.usage });
        }
        if (evt.type === 'message_start' && evt.message) {
          const m = evt.message as { usage?: unknown };
          const u = normalizeUsage({ usage: m.usage });
          if (u) usage = { ...usage, ...u };
        }
      },
      this.opts({ signal: req.signal }),
    );

    return { text, usage, latencyMs: Date.now() - started };
  }

  async parseStructured<T = unknown>(
    req: StructuredRequest,
  ): Promise<StructuredResult<T>> {
    const system = `${req.instructions}\n\n请调用 emit 工具提交结果，不要在正文里输出 JSON。`;

    const toolAttempt: StructuredAttempt = {
      level: 'tool',
      run: async () => {
        const { body, usage } = await this.post(
          {
            model: req.model,
            max_tokens: req.maxTokens ?? 1200,
            system,
            messages: [{ role: 'user', content: req.input }],
            tools: [
              {
                name: 'emit',
                description: '提交抽取结果',
                input_schema: req.schema,
              },
            ],
            tool_choice: { type: 'tool', name: 'emit' },
          },
          req.signal,
        );

        const block = (body.content ?? []).find(
          (c) => c.type === 'tool_use' && c.name === 'emit',
        );
        if (!block || block.input === undefined) {
          throw new ProviderError({
            code: 'unsupported_capability',
            message: '该服务商未按约定返回工具调用',
            retryable: false,
          });
        }
        return {
          raw: JSON.stringify(block.input),
          value: block.input,
          usage,
        };
      },
    };

    const promptAttempt: StructuredAttempt = {
      level: 'prompt',
      run: async () => {
        const { body, usage } = await this.post(
          {
            model: req.model,
            max_tokens: req.maxTokens ?? 1200,
            system: `${req.instructions}\n\n目标 JSON Schema：\n${JSON.stringify(req.schema)}\n\n只输出符合该 Schema 的 JSON 对象，不要输出任何其他文字。`,
            messages: [{ role: 'user', content: req.input }],
          },
          req.signal,
        );
        return { raw: this.textOf(body), usage };
      },
    };

    // Anthropic 没有 json_schema 强制模式，所以第二档跳过
    return runDegradation<T>([toolAttempt, promptAttempt], req.schema);
  }

  async listModels(): Promise<string[]> {
    const res = await withRetry(
      () =>
        getJson(
          buildEndpoint(this.config.baseUrl, '/models'),
          'anthropic',
          this.config.apiKey,
          this.opts(),
        ),
      { maxRetries: this.config.maxRetries, baseDelayMs: this.config.retryBaseDelayMs },
    );
    const data = (res.body as { data?: Array<{ id?: string }> })?.data ?? [];
    return data
      .map((m) => m.id)
      .filter((x): x is string => typeof x === 'string' && x.length > 0);
  }

  /* ---------------- 能力探测 ---------------- */

  private probeModel(models?: string[]): string | null {
    const configured =
      this.config.models.parse ?? this.config.models.analyze ?? this.config.models.deep;
    if (configured) return configured;
    if (models && models.length > 0) {
      const usable = models.filter(
        (m) => !/embed|embedding|whisper|tts|moderation|rerank/i.test(m),
      );
      return (usable.length > 0 ? usable[0] : models[0]) ?? null;
    }
    return null;
  }

  async probe(): Promise<ProbeResult> {
    const capabilities: ProbeCapabilities = {
      connect: false,
      json: false,
      tool: false,
      stream: false,
      listModels: false,
    };
    const errors: Partial<Record<CapabilityKey, string>> = {};
    let models: string[] | undefined;

    try {
      models = await this.listModels();
      capabilities.listModels = true;
      capabilities.connect = true;
    } catch (err) {
      errors.listModels = messageOf(err);
    }

    const model = this.probeModel(models);
    if (!model) {
      if (!capabilities.connect) errors.connect = '没有可用的模型，无法探测';
      return { ok: capabilities.connect, capabilities, models, errors };
    }

    if (!capabilities.connect) {
      try {
        await this.complete({
          model,
          messages: [{ role: 'user', content: '好' }],
          maxTokens: 16,
        });
        capabilities.connect = true;
      } catch (err) {
        errors.connect = messageOf(err);
      }
    }

    if (capabilities.connect) {
      try {
        const r = await this.parseStructured({
          model,
          instructions: '返回一个 JSON 对象 {"ok": true}。',
          input: '请返回 {"ok": true}',
          schema: PROBE_SCHEMA,
          maxTokens: 128,
        });
        if (r.level !== 'review') capabilities.json = true;
        if (r.level === 'tool') capabilities.tool = true;
        else errors.tool = '该服务商未按约定返回工具调用';
      } catch (err) {
        errors.json = messageOf(err);
      }

      try {
        await this.stream(
          { model, messages: [{ role: 'user', content: '好' }], maxTokens: 16 },
          () => undefined,
        );
        capabilities.stream = true;
      } catch (err) {
        errors.stream = messageOf(err);
      }
    }

    return { ok: capabilities.connect, capabilities, models, errors };
  }
}

function messageOf(err: unknown): string {
  if (err instanceof ProviderError) return err.error.message;
  return err instanceof Error ? err.message : String(err);
}