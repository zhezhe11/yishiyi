/**
 * 注册。
 *
 * 本地跑通阶段不做邮箱验证：注册即登录，UI 上注明「未验证邮箱」。
 * 上线前要补发信与验证，否则任何人可以拿别人的邮箱注册。
 */

import {
  clientIp,
  createSession,
  findUserByEmail,
  hashPassword,
  isPlausibleEmail,
  normalizeEmail,
  recordAttempt,
  isHttpsRequest,
  sessionCookie,
  toSessionUser,
} from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { errorJson, failure, isUniqueViolation, json, readJson } from '@/lib/server/request';

const MIN_PASSWORD = 8;

export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? '');

    if (!isPlausibleEmail(email)) return errorJson('邮箱格式不对', 400);
    if (password.length < MIN_PASSWORD) return errorJson(`密码至少 ${MIN_PASSWORD} 位`, 400);
    if (password.length > 200) return errorJson('密码过长', 400);

    const db = await serverDb();

    const existing = await findUserByEmail(db, email);
    if (existing) return errorJson('这个邮箱已经注册过了', 409);

    const { hash, salt } = await hashPassword(password);
    const displayName = email.split('@')[0]?.slice(0, 40) || null;

    const rows = await db.query<{ id: string }>(
      `insert into app_user (email, display_name, password_hash, password_salt)
       values ($1, $2, $3, $4) returning id`,
      [email, displayName, hash, salt],
    );
    const userId = rows[0]?.id;
    if (!userId) return errorJson('建号失败，请重试', 500);

    await recordAttempt(db, email, clientIp(req), true);
    const token = await createSession(db, userId, req.headers.get('user-agent'));
    const user = await findUserByEmail(db, email);

    return json(
      { ok: true, user: user ? toSessionUser(user) : null },
      { status: 201, headers: { 'set-cookie': sessionCookie(token, isHttpsRequest(req)) } },
    );
  } catch (err) {
    if (isUniqueViolation(err)) return errorJson('这个邮箱已经注册过了', 409);
    return failure(err);
  }
}
