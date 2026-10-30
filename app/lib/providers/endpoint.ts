/**
 * 端点拼接。
 *
 * 用户填 Base URL 时最容易填错，所以统一在这里处理：
 * 去尾部斜杠、自动补 /v1、不重复补 /v1、保留路径前缀。
 */

/** 去掉尾部斜杠 */
export function normalizeBaseUrl(input: string): string {
  return input.trim().replace(/\/+$/, '');
}

/**
 * 拼端点。
 * 自动处理尾部斜杠，以及 baseUrl 是否已经含 /v1。
 */
export function buildEndpoint(baseUrl: string, suffix: string): string {
  const base = normalizeBaseUrl(baseUrl);
  if (/\/v\d+$/.test(base)) return `${base}${suffix}`;
  return `${base}/v1${suffix}`;
}