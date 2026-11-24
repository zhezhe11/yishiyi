/**
 * 多路检索 —— 只打平台，不需要任何搜索服务的 Key。
 *
 * Hacker News 管「最近在讨论什么」，B 站补中文内容；
 * GitHub 由调用方按话题决定要不要加（见 run.ts）。
 * 一条查询失败不影响其它几条。
 */

import { platformSearchDetailed } from '@/lib/sources/client';

import { toSearchHits } from './platforms';
import type { SearchHit } from './types';

export interface RunQueriesArgs {
  queries: string[];
  maxResults?: number;
  signal?: AbortSignal;
}

/** 一次最多查几个词 —— 平台接口慢，多了只是让用户等 */
const MAX_QUERIES = 4;

/**
 * 每个查询打这两个平台：B站给中文内容，HN 给英文技术圈动态。
 * 维基百科不在这里 —— 这台机器上连不通（见 lib/sources/index.ts）。
 */
const PLATFORMS = ['hackernews', 'bilibili'] as const;

export async function runQueries(args: RunQueriesArgs): Promise<{
  hits: SearchHit[];
  errors: string[];
}> {
  const queries = args.queries
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, MAX_QUERIES);
  if (queries.length === 0) return { hits: [], errors: [] };

  const limit = args.maxResults ?? 5;
  const results = await Promise.all(
    queries.flatMap((query) =>
      PLATFORMS.map((platform) => platformSearchDetailed({ platform, query, limit })),
    ),
  );

  const merged = new Map<string, SearchHit>();
  const errors: string[] = [];
  for (const r of results) {
    if (r.error) errors.push(r.error);
    for (const hit of toSearchHits(r.hits)) {
      if (hit.url && !merged.has(hit.url)) merged.set(hit.url, hit);
    }
  }

  return {
    hits: [...merged.values()],
    errors: [...new Set(errors)],
  };
}
