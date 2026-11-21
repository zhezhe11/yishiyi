/**
 * 多路检索：一条查询失败不影响其它几条。
 */

import { searchOne, type SearchHit, type SearchProvider } from '@/lib/search/client';

export interface RunQueriesArgs {
  provider: SearchProvider;
  apiKey: string;
  queries: string[];
  maxResults?: number;
  signal?: AbortSignal;
}

export async function runQueries(args: RunQueriesArgs): Promise<{
  hits: SearchHit[];
  errors: string[];
}> {
  const queries = args.queries.slice(0, 6);
  if (queries.length === 0) return { hits: [], errors: [] };

  const results = await Promise.all(
    queries.map((query) =>
      searchOne({
        provider: args.provider,
        apiKey: args.apiKey,
        query,
        maxResults: args.maxResults ?? 5,
        signal: args.signal,
      }),
    ),
  );

  return {
    hits: results.flatMap((r) => r.hits),
    errors: results.map((r) => r.error).filter((e): e is string => !!e),
  };
}
