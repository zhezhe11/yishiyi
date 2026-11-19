/**
 * HTTP 底座 —— 超时、鉴权头、JSON 解析、SSE 流读取、重试。
 */

import { ProviderError, isRetryable, llmErrorFromStatus, llmErrorFromThrown } from './errors';

/** 浏览器直连失败时，经本项目 Next.js 服务端转发的接口 */
export const PROXY_PATH = '/api/llm/proxy';
import type { AuthStyle, Protocol, Usage } from './types';

export interface HttpOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  /** 怎么带 Key。中转站常常只认 Authorization: Bearer */
  authStyle?: AuthStyle;
}

export function authHeaders(
  protocol: Protocol,
  apiKey: string,
  extra?: Record<string, string>,
  authStyle: AuthStyle = 'x-api-key',
): Record<string, string> {
  const h: Record<string, string> = {
    'content-type': 'application/json',
    ...(extra ?? {}),
  };

  if (protocol === 'anthropic') {
    // 官方用 x-api-key；不少中转站只认 Authorization: Bearer
    if (authStyle === 'bearer') {
      if (!h['authorization']) h['authorization'] = `Bearer ${apiKey}`;
    } else {
      if (!h['x-api-key']) h['x-api-key'] = apiKey;
    }
    // 允许覆盖，中转站可能要求别的版本头
    if (!h['anthropic-version']) h['anthropic-version'] = '2023-06-01';
    if (typeof window !== 'undefined') {
      h['anthropic-dangerous-direct-browser-access'] = 'true';
    }
  } else {
    if (!h['authorization']) h['authorization'] = `Bearer ${apiKey}`;
  }
  return h;
}

/**
 * 把「自定义请求头」文本框解析成对象。
 * 每行一个 `名字: 值`，# 开头是注释。写错的整行忽略，不让一个错行把整个接入点弄坏。
 */
export function parseHeaderLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim();
    if (!name || !value) continue;
    out[name] = value;
  }
  return out;
}

/** 反向：对象 → 每行一个，编辑框回显用 */
export function formatHeaderLines(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

export interface HttpResponse {
  status: number;
  body: unknown;
  latencyMs: number;
}

/** 浏览器里跨域直连失败 → 尝试同源服务端转发；静态导出没有该接口则保留原错误 */
export async function fetchWithFallback(
  url: string,
  init: RequestInit,
  opts: {
    protocol: Protocol;
    apiKey: string;
    authStyle?: AuthStyle;
    extraHeaders?: Record<string, string>;
    payload?: unknown;
  },
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    // 用户主动取消或超时，不要换一条路再发一遍
    if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
      throw err;
    }
    if (typeof window === 'undefined') throw err;

    try {
      const proxied = await fetch(PROXY_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url,
          method: init.method ?? 'GET',
          protocol: opts.protocol,
          apiKey: opts.apiKey,
          authStyle: opts.authStyle,
          headers: opts.extraHeaders ?? {},
          payload: opts.payload,
        }),
        signal: init.signal,
      });
      // 静态导出版本没有 /api 路由，返回的是 HTML 404，不应把它当成上游响应
      if ((proxied.headers.get('content-type') ?? '').includes('text/html')) {
        throw err;
      }
      return proxied;
    } catch {
      throw err;
    }
  }
}

/**
 * 发一个 JSON 请求。非 2xx 抛 ProviderError。
 * 超时用 AbortController + 外部 signal 组合。
 */
export async function postJson(
  url: string,
  payload: unknown,
  protocol: Protocol,
  apiKey: string,
  opts: HttpOptions = {},
): Promise<HttpResponse> {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);

  let res: Response;
  try {
    res = await fetchWithFallback(
      url,
      {
        method: 'POST',
        headers: authHeaders(protocol, apiKey, opts.extraHeaders, opts.authStyle),
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      },
      { protocol, apiKey, authStyle: opts.authStyle, extraHeaders: opts.extraHeaders, payload },
    );
  } catch (err) {
    throw new ProviderError(llmErrorFromThrown(err));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }

  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }

  if (!res.ok) {
    throw new ProviderError(llmErrorFromStatus(res.status, body));
  }
  return { status: res.status, body, latencyMs: Date.now() - started };
}

/** GET 一个 JSON 资源。非 2xx 抛 ProviderError。 */
export async function getJson(
  url: string,
  protocol: Protocol,
  apiKey: string,
  opts: HttpOptions = {},
): Promise<HttpResponse> {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);

  let res: Response;
  try {
    res = await fetchWithFallback(
      url,
      {
        method: 'GET',
        headers: authHeaders(protocol, apiKey, opts.extraHeaders, opts.authStyle),
        signal: ctrl.signal,
      },
      { protocol, apiKey, authStyle: opts.authStyle, extraHeaders: opts.extraHeaders },
    );
  } catch (err) {
    throw new ProviderError(llmErrorFromThrown(err));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }

  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) throw new ProviderError(llmErrorFromStatus(res.status, body));
  return { status: res.status, body, latencyMs: Date.now() - started };
}

/** 流式 POST。回调收到每个 SSE data 段。 */
export async function postStream(
  url: string,
  payload: unknown,
  protocol: Protocol,
  apiKey: string,
  onData: (data: string) => void,
  opts: HttpOptions = {},
): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 120_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);

  try {
    const res = await fetchWithFallback(
      url,
      {
        method: 'POST',
        headers: authHeaders(protocol, apiKey, opts.extraHeaders, opts.authStyle),
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      },
      { protocol, apiKey, authStyle: opts.authStyle, extraHeaders: opts.extraHeaders, payload },
    );

    if (!res.ok) {
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* 保留原文 */
      }
      throw new ProviderError(llmErrorFromStatus(res.status, body));
    }
    if (!res.body) {
      throw new ProviderError({
        code: 'unsupported_capability',
        message: '该服务商不支持流式响应',
        retryable: false,
      });
    }
    await readSSE(res.body, onData);
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(llmErrorFromThrown(err));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** 逐段读取 SSE。按空行切分事件，取 data: 行。 */
export async function readSSE(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    let idx = buf.indexOf('\n\n');
    while (idx !== -1) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) {
          onData(trimmed.slice(5).trim());
        }
      }
      idx = buf.indexOf('\n\n');
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 重试包装。只对可重试错误重试，指数退避。
 * maxRetries 是额外重试次数，所以最多调用 maxRetries + 1 次。
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { maxRetries: number; baseDelayMs?: number; signal?: AbortSignal },
): Promise<T> {
  const max = Math.max(0, opts.maxRetries);
  const base = opts.baseDelayMs ?? 400;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= max; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const llmErr = err instanceof ProviderError ? err.error : llmErrorFromThrown(err);
      if (attempt === max || !isRetryable(llmErr) || opts.signal?.aborted) break;
      await sleep(base * 2 ** attempt);
    }
  }
  throw lastErr instanceof ProviderError ? lastErr : new ProviderError(llmErrorFromThrown(lastErr));
}

/** Anthropic / OpenAI 用量字段归一 */
export function normalizeUsage(body: unknown): Usage | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const u = (body as Record<string, unknown>).usage;
  if (!u || typeof u !== 'object') return undefined;
  const o = u as Record<string, unknown>;
  const input = o.input_tokens ?? o.prompt_tokens;
  const output = o.output_tokens ?? o.completion_tokens;
  if (typeof input !== 'number' && typeof output !== 'number') return undefined;
  return {
    inputTokens: typeof input === 'number' ? input : undefined,
    outputTokens: typeof output === 'number' ? output : undefined,
  };
}
/**
 * 地址到底通不通。
 *
 * 浏览器的 fetch 失败时只会给一个 TypeError —— DNS 打不通、端口被禁、对方没在跑、
 * 跨域被拦，长得一模一样。这里用 `mode: 'no-cors'` 再敲一次：这个模式下不检查跨域，
 * 只要域名能解析、连接能建立就会返回一个不透明响应。
 *
 * 于是能分开两种失败：
 *   探得通 + 正常请求失败 → 地址是好的，是它不允许跨域
 *   探不通               → 地址或网络本身有问题
 */
export async function probeReachable(url: string, timeoutMs = 8000): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(url, { mode: 'no-cors', signal: ctrl.signal, cache: 'no-store' });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
