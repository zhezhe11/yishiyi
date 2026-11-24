/**
 * 搜索服务配置的读写。
 *
 * 一台设备一个配置 —— 搜索 Key 不像模型接入点那样需要多个并存。
 */

import type { DbClient } from './client';
import type { SearchProvider } from '@/lib/search/client';
import { isRemote, remote } from '@/lib/data/remote';

export interface SearchConfigRow {
  user_id: string;
  provider: SearchProvider;
  api_key_enc: string | null;
  /** 服务端模式：Key 在服务端，只回一个「有没有」 */
  has_key?: boolean;
  max_results: number;
  updated_at: string;
}

export async function getSearchConfig(
  db: DbClient,
  userId: string,
): Promise<SearchConfigRow | null> {
  if (isRemote(db)) return remote('search-config.getSearchConfig', { userId });
  const rows = await db.query<SearchConfigRow>(
    `select user_id, provider, api_key_enc, max_results, updated_at
       from search_config
      where user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

export async function saveSearchConfig(
  db: DbClient,
  args: {
    userId: string;
    provider: SearchProvider;
    apiKeyEnc: string | null;
    maxResults: number;
    /** 服务端模式：明文 Key，由服务端加密 */
    apiKey?: string;
    /** 服务端模式：没填新 Key 时保留原来的 */
    keepKey?: boolean;
  },
): Promise<void> {
  if (isRemote(db)) return remote('search-config.saveSearchConfig', args);
  await db.query(
    `insert into search_config (user_id, provider, api_key_enc, max_results)
     values ($1, $2, $3, $4)
     on conflict (user_id) do update
       set provider = excluded.provider,
           api_key_enc = excluded.api_key_enc,
           max_results = excluded.max_results,
           updated_at = now()`,
    [args.userId, args.provider, args.apiKeyEnc, args.maxResults],
  );
}

export async function clearSearchConfig(
  db: DbClient,
  userId: string,
): Promise<void> {
  if (isRemote(db)) return remote('search-config.clearSearchConfig', { userId });
  await db.query('delete from search_config where user_id = $1', [userId]);
}
