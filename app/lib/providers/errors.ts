/**
 * 错误映射 —— HTTP 状态码与异常到 LLMError 的唯一事实源。
 *
 * 探测层（lib/setup/classify.ts）与 Provider 层都从这里取，
 * 避免两处各写一套映射然后慢慢漂移。
 */

import type { LLMError, LLMErrorCode } from './types';

/** 把 ProviderError 的载荷包成异常，方便重试逻辑统一处理 */
export class ProviderError extends Error {
  constructor(readonly error: LLMError) {
    super(error.message);
    this.name = 'ProviderError';
  }
}

export function toProviderError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  return new ProviderError(llmErrorFromThrown(err));
}

/** HTTP 状态码 → LLMError */
export function llmErrorFromStatus(status: number, body?: unknown): LLMError {
  const message = extractMessage(body) ?? `HTTP ${status}`;

  const make = (
    code: LLMErrorCode,
    retryable: boolean,
  ): LLMError => ({ code, message, retryable, status });

  if (status === 401) return make('auth', false);
  if (status === 403) return make('permission', false);
  if (status === 404) return make('not_found', false);
  if (status === 405 || status === 501) return make('not_found', false);
  if (status === 400 || status === 422) return make('bad_request', false);
  if (status === 408 || status === 504) return make('timeout', true);
  if (status === 429) return make('rate_limit', true);
  if (status === 529 || status === 503) return make('overloaded', true);
  if (status >= 500) return make('server', true);
  if (status >= 400) return make('bad_request', false);
  return make('server', false);
}

/** 从响应体里抠出一句可读的错误信息 */
export function extractMessage(body: unknown): string | undefined {
  if (!body) return undefined;
  if (typeof body === 'string') return body.slice(0, 300);
  if (typeof body !== 'object') return undefined;

  const o = body as Record<string, unknown>;
  // Anthropic: {type:'error', error:{type, message}}
  const nested = o.error;
  if (nested && typeof nested === 'object') {
    const m = (nested as Record<string, unknown>).message;
    if (typeof m === 'string') return m.slice(0, 300);
  }
  // OpenAI: {error:{message}}
  if (typeof o.message === 'string') return o.message.slice(0, 300);
  if (typeof o.detail === 'string') return o.detail.slice(0, 300);
  return undefined;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.document !== 'undefined';
}

/** 异常 → LLMError */
export function llmErrorFromThrown(err: unknown): LLMError {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (name === 'AbortError' || /abort/i.test(msg)) {
    return { code: 'timeout', message: '请求被中断或超时', retryable: true };
  }

  if (/certificate|ssl|tls/i.test(msg)) {
    return { code: 'network', message: '证书校验失败', retryable: false };
  }

  if (name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(msg)) {
    // 浏览器对 fetch 失败一律只给一个 TypeError，分不出是跨域、DNS、端口被禁
    // 还是对方没在跑。以前这里直接断言「跨域被拦截」并让人改走服务器转发 ——
    // 那条通道还没做，等于把人指到死路上。
    return isBrowser()
      ? {
          code: 'cors',
          message:
            '请求没能发出去：可能是跨域被拦（CORS），也可能地址或端口写错、或者对方服务没在运行。' +
            '浏览器不会告诉我们具体是哪一种，先用「测试连接」确认这个地址能不能通。',
          retryable: false,
        }
      : { code: 'network', message: '网络不可达', retryable: true };
  }

  return { code: 'server', message: msg.slice(0, 300), retryable: true };
}

/** 鉴权类错误：换降级级别也没用，直接失败 */
export function isFatal(err: LLMError): boolean {
  return err.code === 'auth' || err.code === 'permission' || err.code === 'cors';
}

/** 能力类错误：该服务商不支持这一级，跳到下一级 */
export function isCapability(err: LLMError): boolean {
  return (
    err.code === 'unsupported_capability' ||
    err.code === 'bad_request' ||
    err.code === 'not_found'
  );
}

/** 该错误是否值得重试 */
export function isRetryable(err: LLMError): boolean {
  return err.retryable && !isFatal(err);
}