/**
 * 平台原生检索的服务端入口（Web 版）。
 *
 * 只接受 POST，平台白名单，查询词与条数都夹住。
 * 桌面端没有这个路由，走 Electron 主进程的 IPC 调同一份核心。
 *
 * 注意：这个路由没有鉴权。它只读、不碰数据库、不落日志，
 * 出站目标写死在 `lib/sources/*` 里；即便如此，公开部署时应放在反向代理后面。
 */

import { isPlatformId, searchPlatform } from '@/lib/sources';
import { readCookies } from '@/lib/sources/cookies';

// 不声明 runtime：默认就是 Node，且 cacheComponents 下 segment config 会冲突

const MAX_BODY_BYTES = 8 * 1024;
const TIMEOUT_MS = 15_000;

/*
 * 这里刻意不导出 GET：静态导出（桌面 / 安卓）下，GET 路由必须在构建时
 * 静态渲染，否则整个 `build:app` 会失败。客户端判断「有没有服务端」的办法是
 * POST 一次、看到 HTML 404 就当没有 —— 见 lib/sources/client.ts。
 */

export async function POST(req: Request) {
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) {
      return Response.json({ error: '请求体过大' }, { status: 413 });
    }
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }

  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const platform = typeof o.platform === 'string' ? o.platform : '';
  const query = typeof o.query === 'string' ? o.query : '';
  const limit = typeof o.limit === 'number' ? o.limit : 5;

  if (!isPlatformId(platform)) {
    return Response.json({ error: `不支持的平台：${platform || '（空）'}` }, { status: 400 });
  }
  if (!query.trim() || query.length > 200) {
    return Response.json({ error: '查询词为空或过长' }, { status: 400 });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const result = await searchPlatform({
      platform,
      query,
      limit,
      // B站没有 cookie 会被风控；微博/知乎必须要。全从服务端文件读，不经客户端。
      cookies: await readCookies(),
      signal: ctrl.signal,
    });
    return Response.json(result, { headers: { 'cache-control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
