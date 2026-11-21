/**
 * 「AI 精选」的取材部分：让模型给查询词，用搜索服务把真实网页找回来。
 *
 * 为什么不让模型直接「写出几条推荐」：那样链接是编的。这里模型只负责
 * **怎么搜**，内容必须是搜索引擎真实返回的页面 —— 同 §58 的铁律。
 */

import type { DbClient } from '@/lib/db/client';
import { runSearch, type SearchHit } from '@/lib/search/client';
import type { RawItem } from '@/lib/feeds/parse';

/** 每个领域最多几条查询 —— 搜索服务按次计费，别一次打太多 */
export const MAX_QUERIES = 3;

/** 模型不可用时的兜底查询词 */
export function fallbackQueries(name: string, keywords: string[], since: Date): string[] {
  const year = since.getFullYear();
  const kw = keywords.slice(0, 2).join(' ');
  return [
    `${name} ${kw} ${year} 最新`.replace(/\s+/g, ' ').trim(),
    `${name} 本周 进展`.replace(/\s+/g, ' ').trim(),
  ].filter((q, i, arr) => arr.indexOf(q) === i);
}

/**
 * 从模型回复里抠出查询词。
 * 容忍编号、短横线、引号 —— 模型很少严格听话。
 */
export function parseQueryLines(text: string, limit = MAX_QUERIES): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^[-*•]\s*/, '')
      .replace(/^\d+[.、)]\s*/, '')
      .replace(/^["「『]|["」』]$/g, '')
      .trim();
    if (!line) continue;
    if (line.length > 60) continue;
    // 去掉「查询：」这类前缀
    const q = line.replace(/^(查询|search)\s*[:：]\s*/i, '').trim();
    if (!q) continue;
    if (!out.includes(q)) out.push(q);
    if (out.length >= limit) break;
  }
  return out;
}

/** 搜索命中 → 收录格式 */
export function hitsToItems(hits: SearchHit[]): RawItem[] {
  return hits.map((h) => ({
    title: h.title,
    link: h.url,
    // 同一篇文章可能被多条查询命中，用链接做唯一键
    guid: h.url,
    summary: h.snippet,
    author: null,
    publishedAt: h.publishedAt,
  }));
}

/**
 * 每个领域的「AI 检索」伪订阅源。
 *
 * 复用 feed 表：搜索结果需要一个归属，而它天然属于某个领域。
 * `url` 用 `search://` 前缀，避免和真实 RSS 地址混淆。
 */
export async function ensureSearchFeed(
  db: DbClient,
  args: { userId: string; interestId: string; interestName: string },
): Promise<string> {
  const existing = await db.query<{ id: string }>(
    `select id from feed
      where user_id = $1 and interest_id = $2 and kind = 'search'
      limit 1`,
    [args.userId, args.interestId],
  );
  if (existing[0]) return existing[0].id;

  const created = await db.query<{ id: string }>(
    `insert into feed (user_id, interest_id, title, url, kind)
     values ($1, $2, $3, $4, 'search')
     returning id`,
    [args.userId, args.interestId, `${args.interestName} · AI 检索`, `search://${args.interestId}`],
  );
  const id = created[0]?.id;
  if (!id) throw new Error('创建检索源失败');
  return id;
}

/** 跑一条查询，失败返回空数组并带上原因 */
export async function searchOne(args: {
  provider: Parameters<typeof runSearch>[0]['provider'];
  apiKey: string;
  query: string;
  maxResults?: number;
}): Promise<{ hits: SearchHit[]; error: string | null }> {
  try {
    const hits = await runSearch({
      provider: args.provider,
      apiKey: args.apiKey,
      query: args.query,
      maxResults: args.maxResults ?? 5,
    });
    return { hits, error: null };
  } catch (err) {
    return { hits: [], error: err instanceof Error ? err.message : String(err) };
  }
}
