/**
 * 服务端鉴权：密码、会话、限速。
 *
 * 只用 Node 内置 crypto，不引 bcrypt / jwt：
 *   · 密码 scrypt（N=16384），每用户独立 16 字节盐
 *   · 会话是一条数据库记录，浏览器只拿随机 token；
 *     库里存的是 token 的 SHA-256，拖库也换不出登录态
 */

import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import type { DbClient } from '@/lib/db/client';

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export const COOKIE_NAME = 'yishiyi_session';
const SESSION_DAYS = 30;
const SCRYPT_KEYLEN = 64;
/** 15 分钟内同一邮箱失败 10 次就锁一会儿 */
const RATE_WINDOW_MIN = 15;
const RATE_MAX_FAILS = 10;

export interface SessionUser {
  id: string;
  email: string;
  displayName: string | null;
  track: string | null;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string | null;
  display_name: string | null;
  track: string | null;
  created_at: string | Date;
  password_hash: string | null;
  password_salt: string | null;
}

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isPlausibleEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT_KEYLEN);
  return { hash: key.toString('hex'), salt: salt.toString('hex') };
}

export async function verifyPassword(
  password: string,
  hash: string | null,
  salt: string | null,
): Promise<boolean> {
  if (!hash || !salt) return false;
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), SCRYPT_KEYLEN);
  return timingSafeEqual(expected, actual);
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function readToken(req: Request): string | null {
  const raw = req.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== COOKIE_NAME) continue;
    const value = part.slice(idx + 1).trim();
    return value || null;
  }
  return null;
}

export function sessionCookie(token: string, https: boolean): string {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  // 不能按 NODE_ENV 判断：`npm start` 是 production，但本机常是 http://localhost，
  // 带 Secure 的 cookie 会被浏览器直接丢掉，登录看起来成功了却存不住。
  const secure = https ? '; Secure' : '';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/** 请求本身是不是 https：反代会在 x-forwarded-proto 里说明 */
export function isHttpsRequest(req: Request): boolean {
  if (process.env.COOKIE_SECURE === '1') return true;
  return req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';
}

export function clearedCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function createSession(
  db: DbClient,
  userId: string,
  userAgent: string | null,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `insert into session (user_id, token_hash, user_agent, expires_at)
     values ($1, $2, $3, now() + interval '${SESSION_DAYS} days')`,
    [userId, sha256Hex(token), userAgent?.slice(0, 300) ?? null],
  );
  // 顺手清理过期会话；单用户规模下这点开销可以忽略
  await db.query('delete from session where expires_at < now()');
  return token;
}

export async function destroySession(db: DbClient, token: string | null): Promise<void> {
  if (!token) return;
  await db.query('delete from session where token_hash = $1', [sha256Hex(token)]);
}

function toUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email ?? '',
    displayName: row.display_name,
    track: row.track,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** 从请求的 cookie 解析当前用户；无效或过期返回 null */
export async function currentUser(db: DbClient, req: Request): Promise<SessionUser | null> {
  const token = readToken(req);
  if (!token) return null;

  const rows = await db.query<UserRow>(
    `select u.id, u.email, u.display_name, u.track, u.created_at,
            u.password_hash, u.password_salt
       from session s
       join app_user u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()
      limit 1`,
    [sha256Hex(token)],
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export async function findUserByEmail(db: DbClient, email: string): Promise<UserRow | null> {
  const rows = await db.query<UserRow>(
    `select id, email, display_name, track, created_at, password_hash, password_salt
       from app_user where lower(email) = $1 limit 1`,
    [email],
  );
  return rows[0] ?? null;
}

/** 最近窗口内该邮箱的失败次数，用来限速 */
export async function recentFailures(db: DbClient, email: string): Promise<number> {
  const rows = await db.query<{ n: string }>(
    `select count(*)::text as n from login_attempt
      where email = $1 and ok = false
        and created_at > now() - interval '${RATE_WINDOW_MIN} minutes'`,
    [email],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function recordAttempt(
  db: DbClient,
  email: string,
  ip: string | null,
  ok: boolean,
): Promise<void> {
  await db.query('insert into login_attempt (email, ip, ok) values ($1, $2, $3)', [
    email,
    ip,
    ok,
  ]);
}

export const RATE_LIMIT = { windowMinutes: RATE_WINDOW_MIN, maxFails: RATE_MAX_FAILS };

export function clientIp(req: Request): string | null {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || null;
  return req.headers.get('x-real-ip');
}

/** 注册用的用户类型：本地阶段先给一个默认值，之后可在设置里改 */
export function toSessionUser(row: UserRow): SessionUser {
  return toUser(row);
}

export type { UserRow };
