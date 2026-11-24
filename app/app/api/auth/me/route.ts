/**
 * 当前登录用户。
 *
 * 用 POST 而不是 GET：构建开了 `cacheComponents`，读请求数据的 GET 路由
 * 在静态导出（`build:app`）时会因为无法预渲染而报错；POST 在导出时被安全跳过。
 * 这是内部接口，方法语义让位于构建约束。
 */

import { currentUser } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { failure, json } from '@/lib/server/request';

export async function POST(req: Request) {
  try {
    const db = await serverDb();
    const user = await currentUser(db, req);
    if (!user) return json({ ok: false, user: null }, { status: 401 });
    return json({ ok: true, user });
  } catch (err) {
    return failure(err);
  }
}
