/**
 * 迁移执行器。
 *
 * 同一份迁移要能跑在服务端 Postgres 与客户端 PGlite 上（§28.9），
 * 因此只依赖 DbClient 接口，不依赖具体驱动。
 */

import type { DbClient } from './client';
import { MIGRATIONS } from './migrations';

export interface MigrateResult {
  applied: string[];
  alreadyApplied: string[];
}

/**
 * 执行未应用的迁移，按版本号顺序，每个迁移在自己的事务里跑。
 * 幂等：已应用的版本会被跳过。
 */
export async function migrate(db: DbClient): Promise<MigrateResult> {
  await db.exec(`
    create table if not exists schema_migrations (
      version    text primary key,
      name       text not null,
      applied_at timestamptz not null default now()
    );
  `);

  const rows = await db.query<{ version: string }>(
    'select version from schema_migrations',
  );
  const done = new Set(rows.map((r) => r.version));

  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    await db.transaction(async (tx) => {
      await tx.exec(m.up);
      await tx.query(
        'insert into schema_migrations (version, name) values ($1, $2)',
        [m.version, m.name],
      );
    });
    applied.push(m.version);
  }

  return { applied, alreadyApplied: [...done] };
}

/** 当前已应用的版本号列表 */
export async function appliedVersions(db: DbClient): Promise<string[]> {
  const rows = await db.query<{ version: string }>(
    'select version from schema_migrations order by version',
  );
  return rows.map((r) => r.version);
}
