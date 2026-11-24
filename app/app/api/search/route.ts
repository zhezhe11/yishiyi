/**
 * 联网搜索入口。
 *
 * Key 存在服务端（search_config），浏览器只发查询词。
 */

import { currentUser } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { errorJson, json } from '@/lib/server/request';
import { decryptSecret } from '@/lib/server/secret';
import type { DbClient } from '@/lib/db/client';
import { getSearchConfig } from '@/lib/db/search-config';
import { searchOne } from '@/lib/search/client';
import type { SearchProvider } from '@/lib/search/client';

async function configFor(db: DbClient, userId: string) {
  const row = await getSearchConfig(db, userId);
  if (!row) return { configured: false as const };
  const apiKey = await decryptSecret(row.api_key_enc);
  if (!apiKey) return { configured: false as const, needsKey: true };
  return { configured: true as const, row, apiKey };
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      op?: unknown;
      query?: unknown;
      maxResults?: unknown;
    };

    const db = await serverDb();
    const user = await currentUser(db, req);
    if (!user) return errorJson('请先登录', 401);

    const cfg = await configFor(db, user.id);

    if (body.op === 'config') {
      if (!cfg.configured) {
        return json({
          result: { configured: false, needsKey: Boolean(cfg.needsKey) },
        });
      }
      return json({
        result: {
          configured: true,
          provider: cfg.row.provider,
          maxResults: cfg.row.max_results,
        },
      });
    }

    if (body.op !== 'search') return errorJson('未知操作', 400);
    if (!cfg.configured) return errorJson('还没有配置联网搜索的 Key', 400);

    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 300) : '';
    if (!query) return errorJson('缺少查询词', 400);
    const maxResults = Math.min(Math.max(Number(body.maxResults) || 5, 1), 10);

    const { hits, error } = await searchOne({
      provider: cfg.row.provider as SearchProvider,
      apiKey: cfg.apiKey,
      query,
      maxResults,
    });
    return json({ result: { hits, error } });
  } catch (err) {
    console.error('[search]', err);
    return errorJson(err instanceof Error ? err.message.slice(0, 300) : '搜索失败', 500);
  }
}
