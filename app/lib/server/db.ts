/**
 * 服务端数据库单例。
 *
 * 两种驱动，同一个 DbClient 接口、同一套迁移：
 *   · 配了 DATABASE_URL → 真 Postgres（`pg`）
 *   · 没配           → PGlite 跑在 Node 上，数据落在 `.data/pg`
 *
 * 为什么默认用 PGlite：这台开发机没有 Postgres、也没有 Docker，但本地先跑通是
 * 当前阶段的目标。上线时把 DATABASE_URL 填上即可，数据访问层一行都不用改。
 *
 * 限制：PGlite 是单进程的，只适合本地/单用户。多实例部署必须换 `pg`。
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { migrate } from '@/lib/db/migrate';
import type { DbClient } from '@/lib/db/client';
import { PgDbClient } from '@/lib/db/drivers/pg';
import { PgliteDbClient } from '@/lib/db/drivers/pglite';

interface Holder {
  promise: Promise<DbClient> | null;
  /** 开发模式下串行补跑迁移，避免两个请求同时建表 */
  chain: Promise<unknown>;
}

// 挂在 globalThis 上：dev 热重载会重新求值模块，但不会重建全局对象，
// 否则每次改代码都会再开一个 PGlite 实例抢同一个目录。
const globalRef = globalThis as unknown as { __yishiyiServerDb?: Holder };
const holder: Holder = (globalRef.__yishiyiServerDb ??= { promise: null, chain: Promise.resolve() });
// 热重载后还是同一个全局对象，新字段要自己补上
holder.chain ??= Promise.resolve();

export function usingPg(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

async function connect(): Promise<DbClient> {
  const url = process.env.DATABASE_URL;

  const db: DbClient = url
    ? PgDbClient.fromEnv()
    : await (async () => {
        // PGlite 不会自己建目录，父目录不存在会直接 ENOENT
        const dir = path.resolve(process.env.PGLITE_DIR ?? '.data/pg');
        await mkdir(dir, { recursive: true });
        return PgliteDbClient.create({ dataDir: `file://${dir}` });
      })();

  await migrate(db);
  return db;
}

/** 取服务端数据库；首次调用时建连接并跑迁移 */
export async function serverDb(): Promise<DbClient> {
  if (!holder.promise) {
    holder.promise = connect().catch((err) => {
      // 失败不缓存 —— 下次请求可以重试（比如数据库刚起来）
      holder.promise = null;
      throw err;
    });
  }
  const db = await holder.promise;

  // 开发模式下连接是常驻的，新加的迁移文件不会自己生效。
  // 生产环境进程随部署重启，不需要这一步。
  if (process.env.NODE_ENV !== 'production') {
    holder.chain = holder.chain.then(() => migrate(db)).catch(() => undefined);
    await holder.chain;
  }
  return db;
}
