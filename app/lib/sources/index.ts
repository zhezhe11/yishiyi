/**
 * 平台检索的注册表与统一入口。
 *
 * 只收「需要服务端」的平台：GitHub 的搜索接口允许浏览器跨域，
 * 已经在 `lib/agent/trends.ts` 里直连，不需要经过这里。
 */

import { bilibili } from './bilibili';
import type { CookieMap, PlatformAdapter, PlatformId, SourceHit } from './types';

export * from './types';
export { bilibili } from './bilibili';

export const PLATFORMS: PlatformAdapter[] = [bilibili];

export function platformById(id: string): PlatformAdapter | null {
  return PLATFORMS.find((p) => p.id === id) ?? null;
}

export function isPlatformId(v: unknown): v is PlatformId {
  return typeof v === 'string' && PLATFORMS.some((p) => p.id === v);
}

export interface PlatformResult {
  hits: SourceHit[];
  /** 失败原因；成功时是 null。不抛异常 —— 一路失败不该拖垮整次回答 */
  error: string | null;
}

export async function searchPlatform(args: {
  platform: string;
  query: string;
  limit?: number;
  cookies?: CookieMap;
  signal?: AbortSignal;
}): Promise<PlatformResult> {
  const adapter = platformById(args.platform);
  if (!adapter) return { hits: [], error: `不认识的平台：${args.platform}` };

  const query = args.query.trim();
  if (!query) return { hits: [], error: '查询词是空的' };

  if (adapter.needsAuth && !args.cookies?.[adapter.id]) {
    return { hits: [], error: `${adapter.label}需要先登录（设置 › 平台直连）` };
  }

  try {
    const hits = await adapter.search({
      query,
      limit: Math.min(Math.max(args.limit ?? 5, 1), 20),
      cookies: args.cookies ?? {},
      signal: args.signal,
    });
    return { hits, error: null };
  } catch (err) {
    return { hits: [], error: err instanceof Error ? err.message : String(err) };
  }
}
