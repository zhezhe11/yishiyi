/**
 * 远程数据层的标记与调用。
 *
 * 服务器模式下，provider 交给组件的 `db` 并不是真数据库，而是 `remoteDb` ——
 * 一个只会报错的占位。`lib/db/*` 里每个 helper 开头都有
 * `if (isRemote(db)) return remote('模块.函数', args)`，
 * 真正的 SQL 在服务器上、用会话里的 userId 执行。
 *
 * 用 Symbol.for 而不是普通类判断：dev 热重载会重新求值模块，
 * Symbol.for 注册表是全局的，旧实例仍然认得出。
 */

import type { DbClient } from '@/lib/db/client';

const MARK = Symbol.for('yishiyi.remoteDb');

export class RemoteDb implements DbClient {
  readonly [MARK] = true;

  query(): Promise<never> {
    return Promise.reject(new Error('远程模式下不能直接执行 SQL —— 该 helper 缺少分流'));
  }
  exec(): Promise<never> {
    return Promise.reject(new Error('远程模式下不能直接执行 SQL —— 该 helper 缺少分流'));
  }
  transaction(): Promise<never> {
    return Promise.reject(new Error('远程模式下不能开事务 —— 事务要在服务器上完成'));
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export const remoteDb: DbClient = new RemoteDb();

export function isRemote(db: unknown): db is RemoteDb {
  return typeof db === 'object' && db !== null && (db as Record<symbol, unknown>)[MARK] === true;
}

/** 静态包 / 桌面端通过环境变量指向远端服务 */
const BASE = process.env.NEXT_PUBLIC_API_BASE ?? '';

export class Unauthorized extends Error {}

export async function remote<T>(op: string, args?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ op, args: args === undefined ? null : args }),
    });
  } catch {
    throw new Error('连不上服务端 —— 检查网络');
  }

  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new Error('这个版本没有连到账号服务');

  const data = (await res.json()) as { result?: unknown; error?: string };
  if (res.status === 401) {
    // 让 AuthProvider 切回登录页
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('yishiyi:unauthorized'));
    throw new Unauthorized(data.error ?? '登录已过期，请重新登录');
  }
  if (!res.ok) throw new Error(data.error ?? '操作失败');
  return decode(data.result) as T;
}

/** 还原服务端包过的 Map / Set */
function decode(value: unknown): unknown {
  if (value && typeof value === 'object') {
    const marked = value as { __map?: unknown; __set?: unknown };
    if (Array.isArray(marked.__map)) return new Map(marked.__map as [string, unknown][]);
    if (Array.isArray(marked.__set)) return new Set(marked.__set as string[]);
  }
  return value;
}
