/**
 * Hacker News 检索（Algolia 镜像接口）—— 免费、无 Key。
 *
 * 适合「最近有什么新东西」：开源项目、模型发布、工程讨论。
 * 热度用点赞数，比搜索排序更能说明有没有人真在讨论。
 */

import { getJson, plainText } from './http';
import type { PlatformAdapter, SourceHit } from './types';

const API = 'https://hn.algolia.com/api/v1/search';

export const hackernews: PlatformAdapter = {
  id: 'hackernews',
  label: 'Hacker News',
  needsAuth: false,

  async search({ query, limit, signal }) {
    const size = Math.min(Math.max(limit, 1), 20);
    const url = `${API}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${size}`;
    const body = await getJson(url, { signal });
    return parseHackerNews(body, size);
  },
};

interface HnHit {
  objectID?: string;
  title?: string;
  url?: string | null;
  story_text?: string | null;
  points?: number;
  num_comments?: number;
  created_at_i?: number;
}

export function parseHackerNews(body: unknown, limit = 5): SourceHit[] {
  if (!body || typeof body !== 'object') return [];
  const root = body as { hits?: unknown };
  const list = Array.isArray(root.hits) ? (root.hits as HnHit[]) : [];

  const out: SourceHit[] = [];
  for (const it of list) {
    const title = plainText(it.title ?? '');
    if (!title) continue;
    const id = it.objectID ?? '';
    const points = typeof it.points === 'number' ? it.points : 0;
    const comments = typeof it.num_comments === 'number' ? it.num_comments : 0;

    out.push({
      title,
      // 提问帖没有外链，落到 HN 的讨论页
      url: it.url || (id ? `https://news.ycombinator.com/item?id=${id}` : ''),
      snippet: plainText(it.story_text ?? '').slice(0, 240) || `${points} 分 · ${comments} 条评论`,
      publishedAt: typeof it.created_at_i === 'number' ? it.created_at_i * 1000 : null,
      heat: points > 0 ? { label: '点赞', value: points } : null,
    });
    if (out.length >= limit) break;
  }
  return out.filter((h) => h.url);
}
