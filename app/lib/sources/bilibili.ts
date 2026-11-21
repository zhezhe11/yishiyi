/**
 * B站搜索 —— 不需要登录，但只要不带 Referer 就会被拒。
 *
 * 接口是网页端在用的那个，不保证长期稳定：风控时会返回 `code = -412`，
 * 这时按失败处理，让调用方跳过这一路（别的来源照常）。
 */

import { getJson, plainText } from './http';
import type { PlatformAdapter, SourceHit } from './types';

const API = 'https://api.bilibili.com/x/web-interface/search/type';

export const bilibili: PlatformAdapter = {
  id: 'bilibili',
  label: 'B站',
  needsAuth: false,

  async search({ query, limit, cookies, signal }) {
    const size = Math.min(Math.max(limit, 1), 20);
    const url =
      `${API}?search_type=video&page=1&page_size=${size}` +
      `&keyword=${encodeURIComponent(query)}`;

    const body = await getJson(url, {
      headers: {
        referer: 'https://search.bilibili.com/',
        ...(cookies.bilibili ? { cookie: cookies.bilibili } : {}),
      },
      signal,
    });

    return parseBilibili(body, size);
  },
};

interface BiliItem {
  title?: string;
  arcurl?: string;
  bvid?: string;
  play?: number;
  pubdate?: number;
  description?: string;
  author?: string;
}

export function parseBilibili(body: unknown, limit = 10): SourceHit[] {
  if (!body || typeof body !== 'object') return [];
  const root = body as { code?: number; message?: string; data?: { result?: unknown } };

  if (root.code === -412) throw new Error('B站风控拦截（-412），稍后再试或换个关键词');
  if (root.code !== 0) throw new Error(root.message || `B站返回 code ${String(root.code)}`);

  const list = Array.isArray(root.data?.result) ? (root.data?.result as BiliItem[]) : [];

  const out: SourceHit[] = [];
  for (const it of list) {
    const title = plainText(it.title ?? '');
    if (!title) continue;
    const url = it.bvid
      ? `https://www.bilibili.com/video/${it.bvid}`
      : (it.arcurl ?? '').replace(/^http:/, 'https:');
    if (!url) continue;

    const play = typeof it.play === 'number' ? it.play : 0;
    out.push({
      title,
      url,
      snippet: plainText(it.description ?? '') || (it.author ? `UP：${it.author}` : ''),
      publishedAt: it.pubdate ? it.pubdate * 1000 : null,
      heat: play > 0 ? { label: '播放', value: play } : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}
