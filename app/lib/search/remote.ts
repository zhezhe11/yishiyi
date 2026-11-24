'use client';

/**
 * 联网搜索的远程调用。Key 留在服务端，这里只发查询词。
 */

import type { SearchHit, SearchProvider } from '@/lib/search/client';

export type SearchMeta =
  | { configured: true; provider: SearchProvider; maxResults: number }
  | { configured: false; needsKey?: boolean };

interface SearchResult {
  hits: SearchHit[];
  error: string | null;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new Error('这个版本没有连到账号服务');
  const data = (await res.json()) as { result?: T; error?: string };
  if (!res.ok) throw new Error(data.error ?? '搜索失败');
  return data.result as T;
}

export async function fetchSearchMeta(): Promise<SearchMeta> {
  return call<SearchMeta>({ op: 'config' });
}

export async function searchViaServer(query: string, maxResults = 5): Promise<SearchResult> {
  return call<SearchResult>({ op: 'search', query, maxResults });
}
