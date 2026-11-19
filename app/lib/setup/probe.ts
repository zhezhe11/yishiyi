/**
 * 接入点自动探测（§5.4、§33.2 ①、§14.4–§14.6）。
 *
 * 用户只填一个 API Key；协议与地址由程序试出来。
 * 探测轨迹（尝试了什么、哪个成了）会返回给 UI 逐条显示（§14.4）。
 *
 * 探测顺序：
 *   1. 逐个候选试「最轻量的连通请求」→ 第一个连通的即采用
 *   2. 连通后跑能力探测：JSON / 工具调用 / 流式 / 模型列表
 *   3. 全部候选失败 → 返回分组后的可能原因（Key 问题 vs 网络问题，§14.6）
 */

import type { AuthStyle, CapabilityKey, ProbeCapabilities, Protocol } from '@/lib/providers/types';
import { authHeaders, fetchWithFallback } from '@/lib/providers/http';

import { buildCandidates, buildEndpoint, type ProbeCandidate } from './candidates';
import {
  classifyStatus,
  classifyThrown,
  type ProbeErrorKind,
  type ProbeFailure,
} from './classify';

/** 探测过程中不产生错误提示的"正常"失败类别（换候选即可） */
const NETWORK_KINDS: ReadonlySet<ProbeErrorKind> = new Set([
  'network',
  'cors',
  'timeout',
  'tls',
]);

export interface ProbeOptions {
  apiKey: string;
  /**
   * 用户填的地址；留空用官方。
   * 与 ProviderConfig.baseUrl（探测成功后解析出的地址）语义不同，故改名。
   */
  customBaseUrl?: string | null;
  /** 用户选的协议；auto 表示让程序试 */
  protocol: 'auto' | Protocol;
  /** 中转站额外请求头 */
  extraHeaders?: Record<string, string>;
  /** Anthropic 官方 x-api-key，或中转站常用的 Bearer */
  authStyle?: AuthStyle;
  /** 指定探测用模型；不填则从模型列表里挑 */
  model?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface DiscoveryAttempt {
  protocol: Protocol;
  baseUrl: string;
  label: string;
  source: 'official' | 'custom';
  ok: boolean;
  failure?: ProbeFailure;
  ms: number;
}

export interface DiscoveryResult {
  ok: boolean;
  chosen?: { protocol: Protocol; baseUrl: string };
  capabilities: ProbeCapabilities;
  models?: string[];
  attempts: DiscoveryAttempt[];
  failures: ProbeFailure[];
  /** 全部候选失败时挑出的"主要"原因 */
  primaryFailure?: ProbeFailure;
}

const EMPTY_CAPS: ProbeCapabilities = {
  connect: false,
  json: false,
  tool: false,
  stream: false,
  listModels: false,
};

/* ------------------------------------------------------------------ */
/* HTTP 底座                                                           */
/* ------------------------------------------------------------------ */

async function withTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  external?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onAbort = () => ctrl.abort();
  external?.addEventListener('abort', onAbort);
  try {
    return await fn(ctrl.signal);
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}

interface RawResult {
  ok: boolean;
  status?: number;
  body?: unknown;
  error?: ProbeFailure;
}

async function doFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  external?: AbortSignal,
  fallback?: {
    protocol: Protocol;
    apiKey: string;
    authStyle?: AuthStyle;
    extraHeaders?: Record<string, string>;
    payload?: unknown;
  },
): Promise<RawResult> {
  try {
    const res = await withTimeout(
      timeoutMs,
      (signal) =>
        fallback
          ? fetchWithFallback(url, { ...init, signal }, fallback)
          : fetch(url, { ...init, signal }),
      external,
    );
    let body: unknown;
    const text = await res.text();
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = text;
    }
    if (!res.ok) {
      return { ok: false, status: res.status, body };
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return { ok: false, error: classifyThrown(err) };
  }
}

/* ------------------------------------------------------------------ */
/* 连通性：模型列表优先，退回最小补全                                   */
/* ------------------------------------------------------------------ */

async function listModels(
  candidate: ProbeCandidate,
  opts: ProbeOptions,
): Promise<{ ok: boolean; models?: string[]; failure?: ProbeFailure }> {
  const url = buildEndpoint(candidate.baseUrl, '/models');
  const res = await doFetch(
    url,
    { method: 'GET', headers: authHeaders(candidate.protocol, opts.apiKey, opts.extraHeaders, opts.authStyle) },
    opts.timeoutMs ?? 20_000,
    opts.signal,
    {
      protocol: candidate.protocol,
      apiKey: opts.apiKey,
      authStyle: opts.authStyle,
      extraHeaders: opts.extraHeaders,
    },
  );

  if (res.ok) {
    const body = res.body as { data?: Array<{ id?: string }> } | undefined;
    const models = (body?.data ?? [])
      .map((m) => m.id)
      .filter((x): x is string => typeof x === 'string' && x.length > 0);
    return { ok: true, models };
  }

  if (res.error) return { ok: false, failure: res.error };
  return { ok: false, failure: { ...classifyStatus(res.status ?? 0), raw: safeRaw(res.body) } };
}

function safeRaw(body: unknown): string | undefined {
  if (typeof body !== 'string') return undefined;
  return body.slice(0, 300);
}

/** 从模型列表里挑一个适合做探测的 */
export function pickProbeModel(
  models: string[],
  preferred?: string | null,
): string | null {
  if (preferred) return preferred;
  if (models.length === 0) return null;
  const usable = models.filter(
    (m) => !/embed|embedding|whisper|tts|moderation|rerank/i.test(m),
  );
  const pool = usable.length > 0 ? usable : models;
  const chatty = pool.find((m) => /claude|gpt|gemini|qwen|deepseek|glm|yi/i.test(m));
  return chatty ?? pool[0];
}

/* ------------------------------------------------------------------ */
/* 能力探测                                                            */
/* ------------------------------------------------------------------ */

interface CompletionProbe {
  ok: boolean;
  /** 命中的能力 */
  capability?: CapabilityKey;
  failure?: ProbeFailure;
}

async function probeJson(
  candidate: ProbeCandidate,
  model: string,
  opts: ProbeOptions,
): Promise<CompletionProbe> {
  const prompt = '只输出一个 JSON 对象，不要任何其他文字：{"ok":true}';
  const res = await callCompletion(candidate, model, prompt, opts);
  if (!res.ok) return { ok: false, failure: res.failure };

  const text = extractText(candidate.protocol, res.body);
  if (text === undefined) {
    return { ok: false, failure: protocolFailure(candidate.protocol) };
  }
  const parsed = extractJson(text);
  return parsed === undefined
    ? { ok: false, failure: protocolFailure(candidate.protocol) }
    : { ok: true, capability: 'json' };
}

async function probeTool(
  candidate: ProbeCandidate,
  model: string,
  opts: ProbeOptions,
): Promise<CompletionProbe> {
  const tool = {
    name: 'probe_tool',
    description: '仅用于探测工具调用能力',
    input_schema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
  };
  const res = await callCompletion(
    candidate,
    model,
    '调用 probe_tool，参数 ok=true。',
    opts,
    tool,
  );
  if (!res.ok) return { ok: false, failure: res.failure };

  const hasToolCall =
    candidate.protocol === 'anthropic'
      ? ((res.body as { content?: Array<{ type?: string }> })?.content ?? []).some(
          (c) => c?.type === 'tool_use',
        )
      : (((res.body as { choices?: Array<{ message?: { tool_calls?: unknown[] } }> })?.choices ?? [])
          .flatMap((ch) => ch?.message?.tool_calls ?? []) as unknown[]).length > 0;

  return hasToolCall
    ? { ok: true, capability: 'tool' }
    : { ok: false, failure: protocolFailure(candidate.protocol) };
}

async function probeStream(
  candidate: ProbeCandidate,
  model: string,
  opts: ProbeOptions,
): Promise<CompletionProbe> {
  const url =
    candidate.protocol === 'anthropic'
      ? buildEndpoint(candidate.baseUrl, '/messages')
      : buildEndpoint(candidate.baseUrl, '/chat/completions');
  const body = buildBody(candidate.protocol, model, '说"好"', undefined, true);

  try {
    const res = await withTimeout(
      opts.timeoutMs ?? 20_000,
      (signal) =>
        fetchWithFallback(
          url,
          {
            method: 'POST',
            headers: authHeaders(candidate.protocol, opts.apiKey, opts.extraHeaders, opts.authStyle),
            body: JSON.stringify(body),
            signal,
          },
          {
            protocol: candidate.protocol,
            apiKey: opts.apiKey,
            authStyle: opts.authStyle,
            extraHeaders: opts.extraHeaders,
            payload: body,
          },
        ),
      opts.signal,
    );
    if (!res.ok) {
      return {
        ok: false,
        failure: { ...classifyStatus(res.status), raw: undefined },
      };
    }
    if (!res.body) return { ok: false, failure: protocolFailure(candidate.protocol) };
    const reader = res.body.getReader();
    const { value } = await reader.read();
    await reader.cancel().catch(() => undefined);
    return value && value.byteLength > 0
      ? { ok: true, capability: 'stream' }
      : { ok: false, failure: protocolFailure(candidate.protocol) };
  } catch (err) {
    return { ok: false, failure: classifyThrown(err) };
  }
}

function protocolFailure(protocol: Protocol): ProbeFailure {
  return {
    kind: 'protocol',
    title:
      protocol === 'anthropic'
        ? '响应不符合 Anthropic 协议'
        : '响应不符合 OpenAI 兼容格式',
    causes: [
      '该服务商可能不支持这个协议',
      'Base URL 可能指向了别的服务（比如网页控制台而非 API）',
    ],
    tryNextCandidate: true,
    retryable: false,
  };
}

/* ------------------------------------------------------------------ */
/* 补全请求封装                                                        */
/* ------------------------------------------------------------------ */

function buildBody(
  protocol: Protocol,
  model: string,
  prompt: string,
  tool?: unknown,
  stream = false,
): Record<string, unknown> {
  if (protocol === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 64,
      messages: [{ role: 'user', content: prompt }],
    };
    if (tool) {
      body.tools = [tool];
      body.tool_choice = { type: 'tool', name: 'probe_tool' };
    }
    if (stream) body.stream = true;
    return body;
  }
  const body: Record<string, unknown> = {
    model,
    max_tokens: 64,
    messages: [{ role: 'user', content: prompt }],
  };
  if (tool) {
    body.tools = [tool];
    body.tool_choice = { type: 'function', function: { name: 'probe_tool' } };
  }
  if (stream) body.stream = true;
  return body;
}

async function callCompletion(
  candidate: ProbeCandidate,
  model: string,
  prompt: string,
  opts: ProbeOptions,
  tool?: unknown,
): Promise<{ ok: boolean; body?: unknown; failure?: ProbeFailure }> {
  const url =
    candidate.protocol === 'anthropic'
      ? buildEndpoint(candidate.baseUrl, '/messages')
      : buildEndpoint(candidate.baseUrl, '/chat/completions');

  const res = await doFetch(
    url,
    {
      method: 'POST',
      headers: authHeaders(candidate.protocol, opts.apiKey, opts.extraHeaders, opts.authStyle),
      body: JSON.stringify(buildBody(candidate.protocol, model, prompt, tool)),
    },
    opts.timeoutMs ?? 30_000,
    opts.signal,
    {
      protocol: candidate.protocol,
      apiKey: opts.apiKey,
      authStyle: opts.authStyle,
      extraHeaders: opts.extraHeaders,
      payload: buildBody(candidate.protocol, model, prompt, tool),
    },
  );

  if (res.ok) return { ok: true, body: res.body };
  if (res.error) return { ok: false, failure: res.error };
  return {
    ok: false,
    failure: { ...classifyStatus(res.status ?? 0), raw: safeRaw(res.body) },
  };
}

/** 从响应里取文本 */
function extractText(protocol: Protocol, body: unknown): string | undefined {
  if (protocol === 'anthropic') {
    const content = (body as { content?: Array<{ type?: string; text?: string }> })?.content;
    const text = (content ?? [])
      .filter((c) => c?.type === 'text')
      .map((c) => c.text ?? '')
      .join('');
    return text || undefined;
  }
  const choices = (body as { choices?: Array<{ message?: { content?: string } }> })?.choices;
  const text = (choices ?? [])
    .map((ch) => ch?.message?.content ?? '')
    .join('');
  return text || undefined;
}

/** 从可能带围栏的文本里抠出 JSON */
export function extractJson(text: string): unknown | undefined {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    /* 继续尝试 */
  }
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(candidate.slice(first, last + 1));
    } catch {
      /* 放弃 */
    }
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

interface CandidateResult {
  ok: boolean;
  capabilities?: ProbeCapabilities;
  models?: string[];
  failure?: ProbeFailure;
}

async function tryCandidate(
  candidate: ProbeCandidate,
  opts: ProbeOptions,
): Promise<CandidateResult> {
  // 第一步：连通性 —— 优先模型列表（顺带拿到模型名）
  const lm = await listModels(candidate, opts);
  const models = lm.models;
  let model: string | null = pickProbeModel(models ?? [], opts.model);

  if (!lm.ok) {
    const failure = lm.failure as ProbeFailure;
    // 模型列表不支持（404）不算失败 —— 有些中转站没有这个端点
    if (failure.kind !== 'not_found') {
      return { ok: false, failure };
    }
    // 退回用最小补全验证连通性
    model = opts.model ?? null;
    if (!model) {
      return { ok: false, failure };
    }
    const res = await callCompletion(candidate, model, '好', opts);
    if (!res.ok) return { ok: false, failure: res.failure };
  }

  if (!model) {
    return {
      ok: false,
      failure: {
        kind: 'protocol',
        title: '无法确定可用的模型',
        causes: [
          '该地址没有提供模型列表，也没有指定模型名',
          '请在高级设置里手动填写模型 ID',
        ],
        tryNextCandidate: true,
        retryable: false,
      },
    };
  }

  // 第二步：能力探测
  const capabilities: ProbeCapabilities = {
    connect: true,
    json: false,
    tool: false,
    stream: false,
    listModels: lm.ok,
  };

  const jsonProbe = await probeJson(candidate, model, opts);
  if (jsonProbe.ok) capabilities.json = true;

  const toolProbe = await probeTool(candidate, model, opts);
  if (toolProbe.ok) capabilities.tool = true;

  const streamProbe = await probeStream(candidate, model, opts);
  if (streamProbe.ok) capabilities.stream = true;

  return { ok: true, capabilities, models };
}

/** 挑出"主要"失败原因：优先可重试的，其次第一个 */
function pickPrimary(failures: ProbeFailure[]): ProbeFailure | undefined {
  if (failures.length === 0) return undefined;
  const retryable = failures.find((f) => f.retryable);
  return retryable ?? failures[0];
}

/**
 * 主入口：按候选序列探测，找到第一个能用的接入点。
 */
export async function discoverProvider(
  opts: ProbeOptions,
): Promise<DiscoveryResult> {
  const candidates = buildCandidates({
    customBaseUrl: opts.customBaseUrl,
    protocol: opts.protocol,
  });

  const attempts: DiscoveryAttempt[] = [];
  const failures: ProbeFailure[] = [];
  /** 因网络问题失败的地址不再重试（换协议也没用） */
  const deadHosts = new Set<string>();

  for (const c of candidates) {
    if (deadHosts.has(c.baseUrl)) continue;

    const started = Date.now();
    const result = await tryCandidate(c, opts);
    attempts.push({
      protocol: c.protocol,
      baseUrl: c.baseUrl,
      label: c.label,
      source: c.source,
      ok: result.ok,
      failure: result.failure,
      ms: Date.now() - started,
    });

    if (result.ok) {
      return {
        ok: true,
        chosen: { protocol: c.protocol, baseUrl: c.baseUrl },
        capabilities: result.capabilities ?? EMPTY_CAPS,
        models: result.models,
        attempts,
        failures,
      };
    }

    const failure = result.failure as ProbeFailure;
    failures.push(failure);
    if (NETWORK_KINDS.has(failure.kind)) {
      deadHosts.add(c.baseUrl);
    }
    if (!failure.tryNextCandidate) break;
  }

  return {
    ok: false,
    capabilities: EMPTY_CAPS,
    attempts,
    failures,
    primaryFailure: pickPrimary(failures),
  };
}
