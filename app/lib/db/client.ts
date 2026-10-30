/**
 * 数据访问层的统一接口。
 *
 * 同一套 SQL 要能跑在三处：
 *   · 服务端 Postgres（Supabase / CloudBase / 自建）—— pg 驱动
 *   · 客户端本地库（浏览器内 PGlite）—— PGlite 驱动
 *   · 测试 —— PGlite，真 Postgres 语义，无需起服务
 *
 * 因此数据访问层只依赖这个接口，不依赖具体驱动。
 *
 * 依据：《人类成长助手-需求与方案.md》§14 数据模型、§28.9 本地存储选型
 */

/** 一行查询结果 */
export type Row = Record<string, unknown>;

/**
 * 数据客户端。
 *
 * 注意：所有实现都跑在 Node 或浏览器的主线程，不使用 edge runtime
 * （pg 依赖 node:net / node:tls）。
 */
export interface DbClient {
  /**
   * 参数化查询，返回行数组。
   *
   * T 约束用 object 而非 Row —— 具体行类型是普通 interface，
   * 没有索引签名，用 Record<string, unknown> 约束会编译不过。
   */
  query<T extends object = Row>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;

  /** 执行 DDL / 多语句脚本（迁移用） */
  exec(sql: string): Promise<void>;

  /**
   * 事务。回调抛错则回滚。
   * 嵌套调用会加入外层事务（不新建 savepoint）。
   */
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;

  close(): Promise<void>;
}

/** 事务中使用的客户端标记 */
export function isTransactional(client: DbClient): boolean {
  return (client as { inTransaction?: boolean }).inTransaction === true;
}
