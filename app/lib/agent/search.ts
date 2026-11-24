/**
 * 多路检索：一条查询失败不影响其它几条。
 */

import { searchOne, type SearchHit, type SearchProvider } from '@/lib/search/client';
import { searchViaServer } from '@/lib/search/remote';

export interface RunQueriesArgs {
  provider: SearchProvider;
  apiKey: string;
  queries: string[];
  maxResults?: number;
  signal?: AbortSignal;
  /** Key 在服务端：只发查询词 */
  remote?: boolean;
}

export async function runQueries(args: RunQueriesArgs): Promise<{
  hits: SearchHit[];
  errors: string[];
}> {
  const queries = args.queries.slice(0, 6);
  if (queries.length === 0) return { hits: [], errors: [] };

  const results = await Promise.all(
    queries.map((query) =>
      args.remote
        ? searchViaServer(query, args.maxResults ?? 5).catch((err) => ({
            hits: [] as SearchHit[],
            error: err instanceof Error ? err.message : String(err),
          }))
        : searchOne({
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
