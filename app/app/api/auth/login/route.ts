/**
 * 登录。
 *
 * 失败一律回「邮箱或密码不对」，不区分「没这个号」和「密码错」——
 * 否则接口成了邮箱探测器。失败次数进 login_attempt，超限锁 15 分钟。
 */

import {
  RATE_LIMIT,
  clientIp,
  createSession,
  findUserByEmail,
  normalizeEmail,
  recentFailures,
  recordAttempt,
  isHttpsRequest,
  sessionCookie,
  toSessionUser,
  verifyPassword,
} from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { errorJson, failure, json, readJson } from '@/lib/server/request';

export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? '');
    if (!email || !password) return errorJson('请填写邮箱和密码', 400);

    const db = await serverDb();
    const ip = clientIp(req);

    const fails = await recentFailures(db, email);
    if (fails >= RATE_LIMIT.maxFails) {
      return errorJson(
        `尝试次数过多，请 ${RATE_LIMIT.windowMinutes} 分钟后再试`,
        429,
        { retryAfterMinutes: RATE_LIMIT.windowMinutes },
      );
    }

    const row = await findUserByEmail(db, email);
    const ok = row ? await verifyPassword(password, row.password_hash, row.password_salt) : false;

    if (!ok || !row) {
      await recordAttempt(db, email, ip, false);
      return errorJson('邮箱或密码不对', 401, {
        remaining: Math.max(0, RATE_LIMIT.maxFails - fails - 1),
      });
    }

    await recordAttempt(db, email, ip, true);
    const token = await createSession(db, row.id, req.headers.get('user-agent'));

    return json(
      { ok: true, user: toSessionUser(row) },
      { headers: { 'set-cookie': sessionCookie(token, isHttpsRequest(req)) } },
    );
  } catch (err) {
    return failure(err);
  }
}
