/**
 * 服务端健康检查。
 *
 * 为什么是 POST 而不是 GET：普通 Web 构建开了 `cacheComponents`，
 * 不读请求的 GET 路由会在构建期被静态化 —— 那样构建时就会去建数据库，
 * 而且返回的还是构建那一刻的快照。POST 永远是动态的。
 */

import { appliedVersions } from '@/lib/db/migrate';
import { serverDb, usingPg } from '@/lib/server/db';

export async function POST() {
  try {
    const db = await serverDb();
    const version = await db.query<{ v: string }>('select version() as v');
    const applied = await appliedVersions(db);
    const tables = await db.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.tables
        where table_schema = 'public'`,
    );

    return Response.json(
      {
        ok: true,
        driver: usingPg() ? 'pg' : 'pglite',
        version: String(version[0]?.v ?? '').split(' ').slice(0, 2).join(' '),
        migrations: applied.length,
        tables: Number(tables[0]?.n ?? 0),
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    );
  }
}
