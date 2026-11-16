/**
 * 「说一句 → 结构化 → 落库」的编排（M1 主路径）。
 *
 * 这是组合根：把脱敏、解析、评估、落库、审计串起来。
 * 每一步都依赖下面这些层，所以它自己不含业务判断。
 */

import { redact, PlaceholderMap, deriveSalt, type TermEntry } from '@/lib/redact';
import { evaluate, TIER_CEILING } from '@/lib/sensitivity/evaluate';
import { POLICY_VERSION } from '@/lib/sensitivity/policy';
import { parseNarration, type RejectedRecord } from '@/lib/llm/parse';
import { appendAudit } from '@/lib/db/audit';
import { enqueueCapture, type QueueReason } from '@/lib/db/capture-queue';
import { insertRecord } from '@/lib/db/records';
import { indexRecord } from '@/lib/db/record-entities';
import { appendChange } from '@/lib/db/sync';
import { hlcNow, type HLC } from '@/lib/sync/hlc';
import type { DbClient } from '@/lib/db/client';
import type { Domain } from '@/lib/domain/types';
import type {
  DegradeLevel,
  LLMError,
  LLMProvider,
  TrustTier,
  Usage,
} from '@/lib/providers/types';
import { ProviderError } from '@/lib/providers/errors';
import type { EnvelopeRecord } from '@/lib/llm/schemas/envelope';

export interface CaptureInput {
  db: DbClient;
  userId: string;
  /** 用户原始输入 */
  text: string;
  provider: LLMProvider;
  providerTier: TrustTier;
  /** 解析用模型 ID */
  model: string;
  /** 已知域时锁定 schema */
  domain?: Domain;
  /** 用户自定义敏感词 */
  userTerms?: TermEntry[];
  /** 复用已有的占位符映射，保证同一接入点内一致（§26.6） */
  placeholderMap?: PlaceholderMap;
  deviceId?: string;
  /** 本地 HLC，传入则推进并返回 */
  hlc?: HLC;
  thirdPartyNamePolicy?: 'none' | 'keep';
  aggregatePsychState?: boolean;
  signal?: AbortSignal;
}

export interface StoredRecordSummary {
  id: string;
  domain: string;
  kind: string;
  title: string | null;
  level: string;
  sendMode: string;
}

export type CaptureResult =
  | {
      status: 'stored';
      records: StoredRecordSummary[];
      degrade: DegradeLevel;
      usage?: Usage;
      latencyMs: number;
      /** 被 schema 拒绝的记录（已让用户知道，不是静默丢弃） */
      rejected: RejectedRecord[];
      hlc: HLC;
      /** 返回映射表，调用方可按接入点持久化（§26.6） */
      placeholderMap: PlaceholderMap;
    }
  | { status: 'queued'; queueId: string; reason: QueueReason; detail?: string }
  | { status: 'needs_trusted_provider'; currentTier: TrustTier }
  | { status: 'not_a_record'; intent: string }
  | { status: 'error'; error: LLMError };

/**
 * 跑完整条路径。
 *
 * 决策顺序很重要：**先判断能不能发文本，再做任何 LLM 调用**。
 * 否则等于先泄露了再问"能不能发"。
 */
export async function capture(input: CaptureInput): Promise<CaptureResult> {
  const { db, userId, provider } = input;
  const deviceId = input.deviceId ?? 'local';
  const hlc = input.hlc ?? { ms: 0, c: 0, node: deviceId };

  /* ① 脱敏（本地，不出网） */
  const map =
    input.placeholderMap ??
    new PlaceholderMap(deriveSalt(provider.id));
  const redacted = redact(input.text, {
    providerId: provider.id,
    map,
    userTerms: input.userTerms,
  });

  /* ② 能不能发文本？不能就直接进队列，不调模型 */
  if (TIER_CEILING[input.providerTier] !== 'masked') {
    const queued = await enqueueCapture(db, {
      userId,
      text: input.text,
      reason: 'no_text_capability',
      detail: '当前接入点只允许发送数值，自然语言记录需要把接入点设为「我信这个服务商」',
      providerName: provider.config.name,
    });
    return {
      status: 'queued',
      queueId: queued.id,
      reason: 'no_text_capability',
    };
  }

  /* ③ 解析 */
  let parsed;
  try {
    parsed = await parseNarration({
      provider,
      model: input.model,
      text: redacted.text,
      domain: input.domain,
      signal: input.signal,
    });
  } catch (err) {
    // 鉴权 / 跨域这类错误换级别也救不回来，直接抛到这里
    const error =
      err instanceof ProviderError
        ? err.error
        : { code: 'server' as const, message: String(err), retryable: false };
    await appendAudit(db, {
      userId,
      purpose: 'parse',
      providerId: provider.config.id,
      providerName: provider.config.name,
      providerTier: input.providerTier,
      mode: 'masked',
      errorCode: error.code,
      degradeLevel: 'review',
    }).catch(() => undefined);
    return { status: 'error', error };
  }

  /* ④ 审计（成功失败都记，§27.2） */
  await appendAudit(db, {
    userId,
    purpose: 'parse',
    providerId: provider.config.id,
    providerName: provider.config.name,
    providerTier: input.providerTier,
    mode: 'masked',
    domain: parsed.envelope?.domain ?? input.domain ?? null,
    recordCount: parsed.envelope?.records.length ?? 0,
    payloadBytes: new TextEncoder().encode(redacted.text).length,
    inputTokens: parsed.usage?.inputTokens ?? null,
    outputTokens: parsed.usage?.outputTokens ?? null,
    latencyMs: parsed.latencyMs,
    degradeLevel: parsed.degrade,
    maskedCounts: redacted.counts,
    errorCode: parsed.error?.code ?? null,
  }).catch(() => undefined); // 审计写失败不阻断主流程

  /* ⑤ 解析失败 → 进队列 */
  if (!parsed.ok || !parsed.envelope) {
    const queued = await enqueueCapture(db, {
      userId,
      text: input.text,
      reason: 'parse_failed',
      detail: parsed.error?.message ?? '未能解析出结构化结果',
      degradeLevel: parsed.degrade,
      providerName: provider.config.name,
    });
    return {
      status: 'queued',
      queueId: queued.id,
      reason: 'parse_failed',
      detail: parsed.error?.message,
    };
  }

  const envelope = parsed.envelope;

  /* ⑥ 不是记录意图 */
  if (envelope.intent !== 'record') {
    return { status: 'not_a_record', intent: envelope.intent };
  }

  /* ⑦ 没有任何可用记录 */
  if (envelope.records.length === 0) {
    const queued = await enqueueCapture(db, {
      userId,
      text: input.text,
      reason: parsed.rejected.length > 0 ? 'rejected_records' : 'no_records',
      detail:
        parsed.rejected.length > 0
          ? parsed.rejected.map((r) => r.reason).slice(0, 3).join('；')
          : '没有识别出可记录的条目',
      degradeLevel: parsed.degrade,
      providerName: provider.config.name,
    });
    return {
      status: 'queued',
      queueId: queued.id,
      reason: parsed.rejected.length > 0 ? 'rejected_records' : 'no_records',
    };
  }

  // 每条记录可以有自己的域；一条都判不出来才进队列
  const hasDomain = envelope.records.some(
    (r) => (r.domain ?? envelope.domain) !== 'unknown',
  );
  if (!hasDomain) {
    const queued = await enqueueCapture(db, {
      userId,
      text: input.text,
      reason: 'unknown_domain',
      detail: '无法判断这属于哪个领域',
      degradeLevel: parsed.degrade,
      providerName: provider.config.name,
    });
    return { status: 'queued', queueId: queued.id, reason: 'unknown_domain' };
  }

  /* ⑧ 逐条落库 */
  const stored: StoredRecordSummary[] = [];
  let currentHlc = hlc;

  for (const rec of envelope.records) {
    const domain = rec.domain ?? envelope.domain;
    if (domain === 'unknown') continue; // 这一条判不出域，跳过（不影响别的）

    currentHlc = hlcNow(currentHlc);

    const restored = restoreRecord(rec, map);
    const note = typeof restored.fields.note === 'string' ? restored.fields.note : null;
    const payload = { ...restored.fields };
    delete payload.note;

    // 用最终落库的全部文本重新扫一遍，判定才算数（payload 里的字符串也要扫）
    const scan = redact(
      [restored.title ?? '', note ?? '', ...stringValues(payload)].join(' '),
      {
        providerId: provider.id,
        userTerms: input.userTerms,
      },
    );

    const verdict = evaluate({
      domain,
      payload,
      note,
      source: { type: 'ai' },
      providerTier: input.providerTier,
      redact: { counts: scan.counts, personCount: scan.personCount },
      thirdPartyNamePolicy: input.thirdPartyNamePolicy,
      aggregatePsychState: input.aggregatePsychState,
    });

    const occurredAt = parseDate(restored.occurredAt);

    const inserted = await insertRecord(db, {
      userId,
      domain,
      kind: restored.kind,
      occurredAt,
      title: restored.title ?? null,
      note,
      payload,
      confidence: restored.confidence,
      needsReview: restored.needsReview === true || restored.confidence < 0.6,
      verdict,
      policyVersion: POLICY_VERSION,
      source: 'ai',
    });

    await appendChange(db, {
      userId,
      tbl: 'record',
      rowId: inserted.id,
      op: 'upsert',
      fields: {
        domain,
        kind: restored.kind,
        occurred_at: occurredAt.toISOString(),
        title: restored.title ?? null,
        note,
        payload,
        sensitivity: verdict.level,
        send_mode: verdict.sendMode,
      },
      hlc: currentHlc,
      deviceId,
    });

    stored.push({
      id: inserted.id,
      domain,
      kind: restored.kind,
      title: restored.title ?? null,
      level: verdict.level,
      sendMode: verdict.sendMode,
    });

    // 抽实体、建「记录 ↔ 实体」的边 —— 失败不阻断落库，下次回填会补
    try {
      await indexRecord(db, {
        userId,
        recordId: inserted.id,
        domain,
        payload,
        title: restored.title ?? null,
        note,
      });
    } catch {
      /* 忽略 */
    }
  }

  return {
    status: 'stored',
    records: stored,
    degrade: parsed.degrade,
    usage: parsed.usage,
    latencyMs: parsed.latencyMs,
    rejected: parsed.rejected,
    hlc: currentHlc,
    placeholderMap: map,
  };
}

/* ------------------------------------------------------------------ */

/** 把记录里所有字符串的占位符还原成真值 */
function restoreRecord(
  rec: EnvelopeRecord,
  map?: PlaceholderMap,
): EnvelopeRecord {
  if (!map) return rec;
  return {
    ...rec,
    title: typeof rec.title === 'string' ? map.restore(rec.title) : rec.title,
    fields: restoreDeep(rec.fields, map),
  };
}

function restoreDeep(value: unknown, map: PlaceholderMap): Record<string, unknown> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = restoreValue(v, map);
  }
  return out;
}

function restoreValue(v: unknown, map: PlaceholderMap): unknown {
  if (typeof v === 'string') return map.restore(v);
  if (Array.isArray(v)) return v.map((x) => restoreValue(x, map));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
      out[k] = restoreValue(inner, map);
    }
    return out;
  }
  return v;
}

function parseDate(value: unknown): Date {
  if (typeof value === 'string') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/** 收集 payload 里所有字符串值 —— 用于补扫人名/机构/敏感词 */
function stringValues(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(stringValues);
  if (v && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).flatMap(stringValues);
  }
  return [];
}