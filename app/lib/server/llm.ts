/**
 * 服务端的接入点装配。
 *
 * Key 只在这一层解密，出的门面（context）只带模型名与信任等级。
 */

import type { DbClient } from '@/lib/db/client';
import { listProviders, type ProviderRow } from '@/lib/db/providers';
import { createProvider, type LLMProvider } from '@/lib/providers';
import type { LLMPurpose, Protocol, TrustTier } from '@/lib/providers/types';
import { decryptSecret } from '@/lib/server/secret';

export class LlmSetupError extends Error {}

export interface ProviderHandle {
  provider: LLMProvider;
  row: ProviderRow;
}

export async function providerFor(
  db: DbClient,
  userId: string,
  providerId?: string,
): Promise<ProviderHandle> {
  const rows = await listProviders(db, userId);
  const row = providerId
    ? rows.find((r) => r.id === providerId)
    : (rows.find((r) => r.is_default) ?? rows[0]);

  if (!row) throw new LlmSetupError('还没有配置接入点 —— 在「设置 › AI 连接」里加一个。');
  if (!row.api_key_enc) throw new LlmSetupError('接入点没有填 API Key。');

  const apiKey = await decryptSecret(row.api_key_enc);
  if (!apiKey) {
    throw new LlmSetupError('这个 Key 在服务端解不开 —— 请在设置里重新填一次。');
  }

  const provider = createProvider({
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.base_url,
    apiKey,
    headers: row.headers ?? {},
    authStyle: (row.auth_style as 'x-api-key' | 'bearer') ?? 'x-api-key',
    models: row.models ?? {},
    timeoutMs: row.timeout_ms,
    maxRetries: row.max_retries,
    dailyTokenBudget: null,
    tier: row.tier,
    channel: row.channel,
  });

  return { provider, row };
}

export interface PublicContext {
  ready: boolean;
  error?: string;
  provider?: {
    id: string;
    name: string;
    protocol: Protocol;
    baseUrl: string;
    tier: TrustTier;
    models: Partial<Record<LLMPurpose, string>>;
  };
}

export async function publicContext(
  db: DbClient,
  userId: string,
  providerId?: string,
): Promise<PublicContext> {
  try {
    const { row } = await providerFor(db, userId, providerId);
    return {
      ready: true,
      provider: {
        id: row.id,
        name: row.name,
        protocol: row.protocol,
        baseUrl: row.base_url,
        tier: row.tier,
        models: row.models ?? {},
      },
    };
  } catch (err) {
    if (err instanceof LlmSetupError) return { ready: false, error: err.message };
    throw err;
  }
}
