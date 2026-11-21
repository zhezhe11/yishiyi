/**
 * 平台检索的浏览器侧入口。
 *
 * 两条路：
 *   · 桌面端 —— preload 注入的 IPC（`window.__sourceSearch`），没有端口也没有跨域
 *   · Web 版  —— 同源的 /api/sources
 *
 * 拿不到就返回空数组，**绝不抛错**：平台检索是增强，不该让一次问答因此失败。
 */

import type { SourceHit } from './types';

export interface PlatformSearchArgs {
  platform: string;
  query: string;
  limit?: number;
}

interface SourceReply {
  hits: SourceHit[];
  error: string | null;
}

declare global {
  interface Window {
    __sourceSearch?: (args: PlatformSearchArgs) => Promise<SourceReply>;
  }
}

const ENDPOINT = '/api/sources';

/** 这台设备有没有可用的平台检索（桌面端 IPC 或 Web 服务端） */
export function hasSourceApi(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof window.__sourceSearch === 'function';
}

async function call(args: PlatformSearchArgs): Promise<SourceReply | null> {
  if (typeof window === 'undefined') return null;

  // 桌面端：主进程直接调核心逻辑
  if (typeof window.__sourceSearch === 'function') {
    try {
      return await window.__sourceSearch(args);
    } catch {
      return null;
    }
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });

    // 静态导出没有这个路由，会命中 HTML 404 —— 当作「没有服务端」
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || ct.includes('text/html')) return null;

    return (await res.json()) as SourceReply;
  } catch {
    return null;
  }
}

/** 搜一个平台。失败返回空数组，原因可用 platformSearchDetailed 取。 */
export async function platformSearch(args: PlatformSearchArgs): Promise<SourceHit[]> {
  const reply = await call(args);
  return reply?.hits ?? [];
}

/** 带失败原因 —— agent 的调试与设置页的「测试」用 */
export async function platformSearchDetailed(
  args: PlatformSearchArgs,
): Promise<SourceReply> {
  const reply = await call(args);
  return reply ?? { hits: [], error: '没有可用的服务端' };
}
