/**
 * 接入点读写（§5.2、§22.6、§32.2）。
 *
 * API Key 一律以密文入库（lib/keys/crypto.ts），这一层只负责存取，
 * 加解密在服务层做 —— 数据层不应该知道明文长什么样。
 */

import type { DbClient } from './client';
import type { LLMPurpose, Protocol, TrustTier } from '@/lib/providers/types';
import { isRemote, remote } from '@/lib/data/remote';

export interface ProviderRow {
  id: string;
  name: string;
  protocol: Protocol;
  base_url: string;
  /** base64(iv + ciphertext)；null 表示没填 Key */
  api_key_enc: string | null;
  headers: Record<string, string>;
  /** 怎么带 Key：官方 x-api-key，中转站多为 bearer */
  auth_style: string;
  models: Partial<Record<LLMPurpose, string>>;
  tier: TrustTier;
  channel: 'direct' | 'proxy';
  probe_result: Record<string, unknown> | null;
  timeout_ms: number;
  max_retries: number;
  is_default: boolean;
  /** 服务端模式专用：Key 在服务端，只回一个「有没有」 */
  has_key?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProviderInput {
  id?: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  /** 已加密的密文；不传表示保持原样 */
  apiKeyEnc?: string | null;
  /** 服务端模式：明文 Key（服务端负责加密），只在本机同源请求里出现 */
  apiKey?: string;
  models?: Partial<Record<LLMPurpose, string>>;
  tier: TrustTier;
  channel: 'direct' | 'proxy';
  headers?: Record<string, string>;
  /** 'x-api-key'（官方）或 'bearer'（多数中转站） */
  authStyle?: 'x-api-key' | 'bearer';
  isDefault?: boolean;
}

export async function listProviders(
  db: DbClient,
  userId: string,
): Promise<ProviderRow[]> {
  if (isRemote(db)) return remote('providers.listProviders', { userId });
  return db.query<ProviderRow>(
    `select * from provider_config where user_id = $1
      order by is_default desc, created_at`,
    [userId],
  );
}

export async function saveProvider(
  db: DbClient,
  userId: string,
  input: ProviderInput,
): Promise<{ id: string }> {
  if (isRemote(db)) return remote('providers.saveProvider', { userId, input });
  if (input.id) {
    await db.query(
      `update provider_config set
         name = $3, protocol = $4, base_url = $5,
         api_key_enc = coalesce($6, api_key_enc),
         models = $7, tier = $8, channel = $9, headers = $10,
         is_default = $11, auth_style = $12, updated_at = now()
       where id = $2 and user_id = $1`,
      [
        userId,
        input.id,
        input.name,
        input.protocol,
        input.baseUrl,
        input.apiKeyEnc ?? null,
        JSON.stringify(input.models ?? {}),
        input.tier,
        input.channel,
        JSON.stringify(input.headers ?? {}),
        input.isDefault ?? false,
        input.authStyle ?? 'x-api-key',
      ],
    );
    return { id: input.id };
  }

  const rows = await db.query<{ id: string }>(
    `insert into provider_config
       (user_id, name, protocol, base_url, api_key_enc, models, tier, channel, headers, is_default, auth_style)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     returning id`,
    [
      userId,
      input.name,
      input.protocol,
      input.baseUrl,
      input.apiKeyEnc ?? null,
      JSON.stringify(input.models ?? {}),
      input.tier,
      input.channel,
      JSON.stringify(input.headers ?? {}),
      input.isDefault ?? false,
      input.authStyle ?? 'x-api-key',
    ],
  );
  return { id: rows[0].id };
}

export async function deleteProvider(
  db: DbClient,
  userId: string,
  id: string,
): Promise<void> {
  if (isRemote(db)) return remote('providers.deleteProvider', { userId, id });
  await db.query('delete from provider_config where id = $2 and user_id = $1', [
    userId,
    id,
  ]);
}

/** 只允许一个默认接入点 */
export async function setDefaultProvider(
  db: DbClient,
  userId: string,
  id: string,
): Promise<void> {
  if (isRemote(db)) return remote('providers.setDefaultProvider', { userId, id });
  await db.query(
    'update provider_config set is_default = false where user_id = $1',
    [userId],
  );
  await db.query(
    'update provider_config set is_default = true where id = $2 and user_id = $1',
    [userId, id],
  );
}

/* ------------------------------------------------------------------ */
/* 敏感词典                                                             */
/* ------------------------------------------------------------------ */

export interface RedactTermRow {
  id: string;
  term: string;
  category: 'person' | 'org' | 'loc' | 'secret' | 'custom';
  strength: 'strong' | 'weak';
  reversible: boolean;
  enabled: boolean;
}

export async function listTerms(
  db: DbClient,
  userId: string,
): Promise<RedactTermRow[]> {
  if (isRemote(db)) return remote('providers.listTerms', { userId });
  return db.query<RedactTermRow>(
    `select id, term, category, strength, reversible, enabled
       from redact_term where user_id = $1 order by created_at`,
    [userId],
  );
}

export async function addTerm(
  db: DbClient,
  userId: string,
  input: { term: string; category: RedactTermRow['category']; strength?: 'strong' | 'weak' },
): Promise<void> {
  if (isRemote(db)) return remote('providers.addTerm', { userId, input });
  await db.query(
    `insert into redact_term (user_id, term, category, strength)
     values ($1,$2,$3,$4)
     on conflict (user_id, term) do update set category = excluded.category, strength = excluded.strength`,
    [userId, input.term.trim(), input.category, input.strength ?? 'strong'],
  );
}

export async function removeTerm(
  db: DbClient,
  userId: string,
  term: string,
): Promise<void> {
  if (isRemote(db)) return remote('providers.removeTerm', { userId, term });
  await db.query('delete from redact_term where user_id = $1 and term = $2', [
    userId,
    term,
  ]);
}