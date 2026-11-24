/**
 * 服务端密钥加密。
 *
 * 接入点的 API Key 现在是服务端的秘密：浏览器只发一次明文（同源 HTTPS），
 * 之后永远只看到「已配置」三个字。密文用 AES-256-GCM，密钥来自：
 *   · 环境变量 SECRET_KEY（32 字节，base64 或 64 位 hex）—— 上线用这个
 *   · 没配时落到 .data/secret.key（本地跑通用；备份时要一起带走，
 *     丢了所有已存的 Key 都解不开，用户得重填）
 *
 * 前缀 `srv1.` 让客户端旧格式（`enc:v1:`，用设备 localStorage 里的密钥）
 * 一眼可辨：服务端解不开，直接当作「没有 Key」处理。
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PREFIX = 'srv1.';
const globalRef = globalThis as unknown as { __yishiyiSecret?: Promise<Buffer> };

async function material(): Promise<Buffer> {
  const env = process.env.SECRET_KEY?.trim();
  if (env) {
    const raw = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64');
    if (raw.length !== 32) throw new Error('SECRET_KEY 必须是 32 字节（base64 或 64 位 hex）');
    return raw;
  }

  const file = path.resolve(process.env.SECRET_FILE ?? '.data/secret.key');
  try {
    const raw = await readFile(file);
    if (raw.length === 32) return raw;
  } catch {
    // 第一次运行：下面生成
  }
  await mkdir(path.dirname(file), { recursive: true });
  const raw = randomBytes(32);
  await writeFile(file, raw, { mode: 0o600 });
  console.warn('[secret] 未设置 SECRET_KEY，已生成 .data/secret.key；备份时请一并保留');
  return raw;
}

function keyMaterial(): Promise<Buffer> {
  return (globalRef.__yishiyiSecret ??= material().catch((err) => {
    globalRef.__yishiyiSecret = undefined;
    throw err;
  }));
}

export async function encryptSecret(plain: string): Promise<string> {
  const key = await keyMaterial();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return (
    PREFIX +
    [iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.')
  );
}

/** 解不开（换了密钥、或是客户端旧密文）一律返回 null，由调用方提示重填 */
export async function decryptSecret(enc: string | null | undefined): Promise<string | null> {
  if (!enc || !enc.startsWith(PREFIX)) return null;
  const [ivB64, tagB64, bodyB64] = enc.slice(PREFIX.length).split('.');
  if (!ivB64 || !tagB64 || !bodyB64) return null;
  try {
    const key = await keyMaterial();
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(bodyB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** 给客户端看的：只说明有没有存过 Key */
export function hasSecret(enc: string | null | undefined): boolean {
  return Boolean(enc && enc.startsWith(PREFIX));
}
