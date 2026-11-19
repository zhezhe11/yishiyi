/**
 * OpenAI 兼容协议适配器（/v1/chat/completions）。
 *
 * 中转站绝大多数走这个协议。三档都能用：
 *   tool use → response_format json_schema → 提示约束
 */

import { buildEndpoint } from './endpoint';
import { extractText } from './extract';
import { ProviderError } from './errors';
import { getJson, normalizeUsage, postJson, postStream, withRetry } from './http';
import { runDegradation, type StructuredAttempt } from './structured';
import type {
  CapabilityKey,
  ChatMessage,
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

interface OpenAIMessage {
  content?: string | null;
  tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
}

interface OpenAIBody {
  choices?: Array<{ message?: OpenAIMessage; delta?: { content?: string } }>;
  usage?: unknown;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly protocol = 'openai' as const;

  constructor(readonly config: ProviderConfig) {}

  get id(): string {
    return this.config.id;
  }

  /* ---------------- 基础请求 ---------------- */

  private messages(system: string | undefined, messages: ChatMessage[]) {
    return system ? [{ role: 'system', content: system }, ...messages] : messages;
  }

  private body(req: CompletionRequest, stream = false): Record<string, unknown> {
    const b: Record<string, unknown> = {
      model: req.model,
      messages: this.messages(req.system, req.messages),
      max_tokens: req.maxTokens ?? 1024,
    };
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

  private async post(
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<{ body: OpenAIBody; usage?: Usage }> {
    const res = await withRetry(
      () =>
        postJson(
          buildEndpoint(this.config.baseUrl, '/chat/completions'),
          payload,
          'openai',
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
      body: (res.body ?? {}) as OpenAIBody,
      usage: normalizeUsage(res.body),
    };
  }

  private textOf(body: OpenAIBody): string {
    return extractText('openai', body).text;
  }

  /* ---------------- LLMProvider ---------------- */

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    const { body, usage } = await this.post(this.body(req), req.signal);
    const ex = extractText('openai', body);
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
      buildEndpoint(this.config.baseUrl, '/chat/completions'),
      this.body(req, true),
      'openai',
      this.config.apiKey,
      (data) => {
        if (!data || data === '[DONE]') return;
        let evt: OpenAIBody & { usage?: unknown };
        try {
          evt = JSON.parse(data) as OpenAIBody & { usage?: unknown };
        } catch {
          return;
        }
        const delta = evt.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
        const u = normalizeUsage({ usage: evt.usage });
        if (u) usage = u;
      },
      this.opts({ signal: req.signal }),
    );

    return { text, usage, latencyMs: Date.now() - started };
  }

  async parseStructured<T = unknown>(
    req: StructuredRequest,
  ): Promise<StructuredResult<T>> {
    const base = {
      model: req.model,
      max_tokens: req.maxTokens ?? 1200,
    };

    /* 第 1 级：函数调用 */
    const toolAttempt: StructuredAttempt = {
      level: 'tool',
      run: async () => {
        const { body, usage } = await this.post(
          {
            ...base,
            messages: this.messages(
              `${req.instructions}\n\n请调用 emit 函数提交结果。`,
              [{ role: 'user', content: req.input }],
            ),
            tools: [
              {
                type: 'function',
                function: {
                  name: 'emit',
                  description: '提交抽取结果',
                  parameters: req.schema,
                },
              },
            ],
            tool_choice: { type: 'function', function: { name: 'emit' } },
          },
          req.signal,
        );

        const call = body.choices?.[0]?.message?.tool_calls?.[0]?.function;
        const args = call?.arguments;
        if (typeof args !== 'string' || args.length === 0) {
          throw new ProviderError({
            code: 'unsupported_capability',
            message: '该服务商未按约定返回函数调用',
            retryable: false,
          });
        }
        return { raw: args, usage };
      },
    };

    /* 第 2 级：response_format: json_schema */
    const schemaAttempt: StructuredAttempt = {
      level: 'json_schema',
      run: async () => {
        const { body, usage } = await this.post(
          {
            ...base,
            messages: this.messages(req.instructions, [
              { role: 'user', content: req.input },
            ]),
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'emit',
                schema: req.schema,
              },
            },
          },
          req.signal,
        );
        return { raw: this.textOf(body), usage };
      },
    };

    /* 第 3 级：json_object —— 很多中转站不支持 json_schema，但支持这个 */
    const jsonObjectAttempt: StructuredAttempt = {
      level: 'json_schema',
      run: async () => {
        const { body, usage } = await this.post(
          {
            ...base,
            messages: this.messages(req.instructions, [
              { role: 'user', content: req.input },
            ]),
            response_format: { type: 'json_object' },
          },
          req.signal,
        );
        return { raw: this.textOf(body), usage };
      },
    };

    /* 第 4 级：提示约束 */
    const promptAttempt: StructuredAttempt = {
      level: 'prompt',
      run: async () => {
        const { body, usage } = await this.post(
          {
            ...base,
            messages: this.messages(
              `${req.instructions}\n\n目标 JSON Schema：\n${JSON.stringify(req.schema)}\n\n只输出符合该 Schema 的 JSON 对象，不要输出任何其他文字。`,
              [{ role: 'user', content: req.input }],
            ),
          },
          req.signal,
        );
        return { raw: this.textOf(body), usage };
      },
    };

    return runDegradation<T>(
      [toolAttempt, schemaAttempt, jsonObjectAttempt, promptAttempt],
      req.schema,
    );
  }

  async listModels(): Promise<string[]> {
    const res = await withRetry(
      () =>
        getJson(
          buildEndpoint(this.config.baseUrl, '/models'),
          'openai',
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
        capabilities.tool = r.level === 'tool';
        if (!capabilities.tool) errors.tool = '该服务商未按约定返回函数调用';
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