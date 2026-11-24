/**
 * 审计写入与查询（§27.1、§27.2）。
 *
 * 铁律：审计表里没有 content / payload / prompt 字段。
 * masked_counts 只存类型与数量，绝不存值。
 */

import type { DbClient } from './client';
import { isRemote, remote } from '@/lib/data/remote';

export interface AuditInput {
  userId: string;
  /** 一次操作产生的多次调用串起来 */
  sessionId?: string | null;
  purpose: 'parse' | 'analyze' | 'deep' | 'probe' | 'guard' | 'review';
  providerId?: string | null;
  /** 快照而非外键引用 */
  providerName: string;
  providerTier: 'trusted' | 'semi' | 'untrusted';
  mode: 'aggregate' | 'numbers' | 'masked' | 'full' | 'none';
  domain?: string | null;
  recordCount?: number;
  entityCount?: number;
  payloadBytes?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  degradeLevel?:
    | 'tool'
    | 'json_schema'
    | 'prompt'
    | 'repair'
    | 'review'
    | null;
  /** {PERSON:2, ORG:1, MONEY:3} —— 只有类型与数量 */
  maskedCounts?: Record<string, number>;
  previewConfirmed?: boolean | null;
  errorCode?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 追加一条审计。
 * 失败也写（带 errorCode）—— 失败也是数据流向的一部分。
 */
export async function appendAudit(
  db: DbClient,
  input: AuditInput,
): Promise<void> {
  if (isRemote(db)) return remote('audit.appendAudit', input);
  // providerId 是外键，非 UUID（比如测试里的临时 id）会被数据库拒绝，
  // 审计不必因此整条丢掉 —— 降级为 null，其余信息照记。
  const providerId =
    input.providerId && UUID_RE.test(input.providerId)
      ? input.providerId
      : null;

  await db.query(
    `insert into llm_audit (
       user_id, session_id, purpose, provider_id, provider_name, provider_tier,
       mode, domain, record_count, entity_count, payload_bytes,
       input_tokens, output_tokens, latency_ms, degrade_level,
       masked_counts, preview_confirmed, error_code
     ) values (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
     )`,
    [
      input.userId,
      input.sessionId ?? null,
      input.purpose,
      providerId,
      input.providerName,
      input.providerTier,
      input.mode,
      input.domain ?? null,
      input.recordCount ?? 0,
      input.entityCount ?? 0,
      input.payloadBytes ?? 0,
      input.inputTokens ?? null,
      input.outputTokens ?? null,
      input.latencyMs ?? null,
      input.degradeLevel ?? null,
      JSON.stringify(input.maskedCounts ?? {}),
      input.previewConfirmed ?? null,
      input.errorCode ?? null,
    ],
  );
}

export interface AuditRow {
  id: string;
  at: string;
  session_id: string | null;
  purpose: string;
  provider_id: string | null;
  provider_name: string;
  provider_tier: string;
  mode: string;
  domain: string | null;
  record_count: number;
  entity_count: number;
  payload_bytes: number;
  input_tokens: number | null;
  output_tokens: number | null;
  latency_ms: number | null;
  degrade_level: string | null;
  masked_counts: Record<string, number>;
  preview_confirmed: boolean | null;
  error_code: string | null;
}

export async function listAudit(
  db: DbClient,
  args: { userId: string; limit?: number; purpose?: string },
): Promise<AuditRow[]> {
  if (isRemote(db)) return remote('audit.listAudit', args);
  const limit = Math.min(args.limit ?? 100, 500);
  if (args.purpose) {
    return db.query<AuditRow>(
      `select * from llm_audit
        where user_id = $1 and purpose = $2
        order by at desc limit $3`,
      [args.userId, args.purpose, limit],
    );
  }
  return db.query<AuditRow>(
    `select * from llm_audit
      where user_id = $1
      order by at desc limit $2`,
    [args.userId, limit],
  );
}

/** 近 N 天的外发统计 —— 泄露面报告用（§27.4） */
export async function auditSummary(
  db: DbClient,
  args: { userId: string; days?: number },
): Promise<{
  calls: number;
  recordsTouched: number;
  inputTokens: number;
  outputTokens: number;
  byProvider: Array<{ provider: string; tier: string; calls: number }>;
}> {
  if (isRemote(db)) return remote('audit.auditSummary', args);
  const days = args.days ?? 30;
  const rows = await db.query<{
    calls: string;
    records: string;
    input_tokens: string;
    output_tokens: string;
  }>(
    `select count(*)::text            as calls,
            coalesce(sum(record_count),0)::text as records,
            coalesce(sum(input_tokens),0)::text  as input_tokens,
            coalesce(sum(output_tokens),0)::text as output_tokens
       from llm_audit
      where user_id = $1 and at >= now() - ($2 * interval '1 day')`,
    [args.userId, days],
  );

  const byProvider = await db.query<{
    provider: string;
    tier: string;
    calls: string;
  }>(
    `select provider_name as provider, provider_tier as tier, count(*)::text as calls
       from llm_audit
      where user_id = $1 and at >= now() - ($2 * interval '1 day')
      group by provider_name, provider_tier
      order by count(*) desc`,
    [args.userId, days],
  );

  const r = rows[0];
  return {
    calls: Number(r?.calls ?? 0),
    recordsTouched: Number(r?.records ?? 0),
    inputTokens: Number(r?.input_tokens ?? 0),
    outputTokens: Number(r?.output_tokens ?? 0),
    byProvider: byProvider.map((p) => ({
      provider: p.provider,
      tier: p.tier,
      calls: Number(p.calls),
    })),
  };
}
