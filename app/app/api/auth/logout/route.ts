/**
 * 登出：删掉服务端会话，清掉 cookie。
 */

import { clearedCookie, destroySession, readToken } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { failure, json } from '@/lib/server/request';

export async function POST(req: Request) {
  try {
    const db = await serverDb();
    await destroySession(db, readToken(req));
    return json({ ok: true }, { headers: { 'set-cookie': clearedCookie() } });
  } catch (err) {
    return failure(err);
  }
}
