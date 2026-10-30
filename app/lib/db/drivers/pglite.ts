/**
 * PGlite 驱动 —— 浏览器内本地库（§28.9）与测试环境。
 *
 * 真 Postgres 语义（同一个 WASM 构建的 Postgres），所以同一份 SQL
 * 在本地 PGlite 与服务端 Postgres 上行为一致 —— 这正是 §28.9 选它的理由。
 */

import { PGlite } from '@electric-sql/pglite';

import type { DbClient, Row } from '../client';

/** PGlite 的 query/exec 表面（数据库或事务对象都满足） */
type PgliteRunner = {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
};

export interface PgliteOptions {
  /** 'memory://' 为内存库；'idb://name' 持久化到 IndexedDB */
  dataDir?: string;
}

export class PgliteDbClient implements DbClient {
  constructor(
    private readonly runner: PgliteRunner,
    private readonly closer: (() => Promise<void>) | null = null,
  ) {}

  /** 新建一个 PGlite 实例 */
  static async create(options: PgliteOptions = {}): Promise<PgliteDbClient> {
    const dataDir = options.dataDir ?? 'memory://';
    const db = await PGlite.create({ dataDir });
    return new PgliteDbClient(db as unknown as PgliteRunner, () => db.close());
  }

  async query<T extends object = Row>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    const res = await this.runner.query<T>(
      sql,
      params ? [...params] : undefined,
    );
    return res.rows;
  }

  /** 多语句 DDL */
  async exec(sql: string): Promise<void> {
    await this.runner.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const db = this.runner as unknown as {
      transaction?: <R>(
        cb: (tx: unknown) => Promise<R>,
      ) => Promise<R>;
    };
    if (!db.transaction) {
      // 已处于事务对象中（没有 transaction 方法）→ 加入外层
      return fn(this);
    }
    return db.transaction(async (tx) =>
      fn(new PgliteDbClient(tx as unknown as PgliteRunner)),
    );
  }

  async close(): Promise<void> {
    if (this.closer) await this.closer();
  }
}
