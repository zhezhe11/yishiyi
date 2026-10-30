/**
 * HTTP 底座 —— 超时、鉴权头、JSON 解析、SSE 流读取、重试。
 */

import { ProviderError, isRetryable, llmErrorFromStatus, llmErrorFromThrown } from './errors';
import type { Protocol, Usage } from './types';

export interface HttpOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
}

export function authHeaders(
  protocol: Protocol,
  apiKey: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const h: Record<string, string> = {
    'content-type': 'application/json',
    ...(extra ?? {}),
  };
  if (protocol === 'anthropic') {
    h['x-api-key'] = apiKey;
    // 允许覆盖，中转站可能要求别的版本头
    if (!h['anthropic-version']) h['anthropic-version'] = '2023-06-01';
    if (typeof window !== 'undefined') {
      h['anthropic-dangerous-direct-browser-access'] = 'true';
    }
  } else {
    h['authorization'] = `Bearer ${apiKey}`;
  }
  return h;
}

export interface HttpResponse {
  status: number;
  body: unknown;
  latencyMs: number;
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
    res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(protocol, apiKey, opts.extraHeaders),
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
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
    res = await fetch(url, {
      method: 'GET',
      headers: authHeaders(protocol, apiKey, opts.extraHeaders),
      signal: ctrl.signal,
    });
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
    const res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(protocol, apiKey, opts.extraHeaders),
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });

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