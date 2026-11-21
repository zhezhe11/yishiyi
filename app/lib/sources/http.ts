/**
 * 平台接口的取数底座 —— 统一 UA、Referer、超时与错误文案。
 *
 * 这些接口都要求像浏览器一样请求：没有 UA 或 Referer 会被直接拒。
 */

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

export interface GetJsonOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function getJson(url: string, opts: GetJsonOptions = {}): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);

  try {
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...(opts.headers ?? {}) },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      // 412 / 403 / 429 基本都是风控或限流，笼统的「HTTP 4xx」帮不上忙
      if (res.status === 412 || res.status === 403) {
        throw new Error(
          `平台风控拦截（HTTP ${res.status}）—— 需要在 .data/sources-cookies.json 里放一份该平台的浏览器 cookie`,
        );
      }
      if (res.status === 429) throw new Error('平台限流了，稍后再试');
      throw new Error(`平台接口返回 HTTP ${res.status}`);
    }
    return (await res.json()) as unknown;
  } catch (err) {
    throw new Error(explain(err));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

function explain(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '平台接口超时';
    // 已经被上层包装过的中文错误直接透传
    if (/[一-龥]/.test(err.message)) return err.message;
    if (err.name === 'TypeError') return '连不上平台接口（可能被限流或网络不通）';
    return err.message;
  }
  return String(err);
}

/** 去掉平台返回里的高亮标签与实体 */
export function plainText(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
