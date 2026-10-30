/**
 * pg 驱动 —— 服务端 Postgres（Supabase / CloudBase / 自建）。
 *
 * 必须跑在 Node runtime：pg 依赖 node:net / node:tls。
 * Route Handler 里需要 `export const runtime = 'nodejs'`。
 */

import { Pool, type PoolClient, type QueryResultRow } from 'pg';

import type { DbClient, Row } from '../client';

export interface PgOptions {
  connectionString?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean;
  max?: number;
  /** 连接池空闲超时（毫秒） */
  idleTimeoutMillis?: number;
}

type PgRunner = {
  query(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: QueryResultRow[] }>;
};

export class PgDbClient implements DbClient {
  constructor(
    private readonly runner: PgRunner,
    private readonly pool: Pool | null = null,
    private readonly inTransaction = false,
  ) {}

  /** 从环境变量建连接池：DATABASE_URL 优先 */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): PgDbClient {
    const connectionString = env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        '缺少 DATABASE_URL —— 无法建立服务端数据库连接。' +
          '本地开发可用 PGlite（见 lib/db/drivers/pglite.ts）。',
      );
    }
    const pool = new Pool({
      connectionString,
      ssl: env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
      max: Number(env.DATABASE_POOL_MAX ?? 10),
      idleTimeoutMillis: Number(env.DATABASE_IDLE_TIMEOUT_MS ?? 30_000),
    });
    return new PgDbClient(pool, pool);
  }

  async query<T extends object = Row>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    const res = await this.runner.query(sql, params);
    return res.rows as T[];
  }

  /** DDL / 多语句。pg 在无参数时走简单查询协议，支持多语句。 */
  async exec(sql: string): Promise<void> {
    await this.runner.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    // 已在事务中 → 加入外层事务，不另开 savepoint
    if (!this.pool) return fn(this);

    const client: PoolClient = await this.pool.connect();
    const tx = new PgDbClient(client, null, true);
    try {
      await client.query('begin');
      const result = await fn(tx);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
  }

  /** 是否处于事务中 */
  get transactional(): boolean {
    return this.inTransaction;
  }
}
