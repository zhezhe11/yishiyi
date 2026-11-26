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
import { insertRecord, listRecentTitles } from '@/lib/db/records';
import { buildClassificationPrior } from '@/lib/llm/prior';
import { fallbackTitle } from '@/lib/llm/normalize-values';
import { extractFuturePlans } from './plans';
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
import type { Clarification, EnvelopeRecord } from '@/lib/llm/schemas/envelope';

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
  /** 双跑投票：两次解析，不一致就整批标待确认（成本翻倍，默认关） */
  vote?: boolean;
  signal?: AbortSignal;
}

/**
 * 模型自己也不确定的记录 —— 落库时标 needs_review，界面上会提示核对。
 * 阈值 0.6 是经验值：低于它的记录里，域或字段至少有一样要人看一眼。
 */
export function needsReviewOf(rec: { confidence: number; needsReview?: boolean }): boolean {
  return rec.needsReview === true || rec.confidence < 0.6;
}

export interface StoredRecordSummary {
  id: string;
  domain: string;
  kind: string;
  title: string | null;
  level: string;
  sendMode: string;
  /** 模型自己也不确定（置信度 < 0.6 或显式标了 needsReview） */
  needsReview: boolean;
}

export type CaptureResult =
  | {
      status: 'stored';
      records: StoredRecordSummary[];
      /** 模型觉得缺信息、想问用户的问题（最多两条） */
      clarifications: Clarification[];
      degrade: DegradeLevel;
      usage?: Usage;
      latencyMs: number;
      /** 被 schema 拒绝的记录（已让用户知道，不是静默丢弃） */
      rejected: RejectedRecord[];
      hlc: HLC;
      /** 返回映射表，调用方可按接入点持久化（§26.6） */
      placeholderMap: PlaceholderMap;
      /** 同一段里提到的未来动作，由调用方加入待办 */
      plans: string[];
    }
  | { status: 'planned'; plans: string[] }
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

  /* ② 能不能发文本？不能就不调模型，直接告诉调用方 */
  if (TIER_CEILING[input.providerTier] !== 'masked') {
    return { status: 'needs_trusted_provider', currentTier: input.providerTier };
  }

  /*
   * ③a 分类先验：把用户自己的历史归类压成几行拼进提示词。
   * 这些标题是真实值，必须和原文一样过一遍脱敏再用。
   */
  let prior = '';
  try {
    const samples = await listRecentTitles(db, { userId });
    const text = buildClassificationPrior(samples);
    if (text) {
      prior = redact(text, {
        providerId: provider.id,
        map,
        userTerms: input.userTerms,
      }).text;
    }
  } catch {
    // 先验只是增强 —— 查不到就当没有，不影响主流程
    prior = '';
  }

  /* ③ 解析 */
  let parsed;
  try {
    parsed = await parseNarration({
      provider,
      model: input.model,
      text: redacted.text,
      domain: input.domain,
      prior,
      vote: input.vote,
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

  /* ⑤ 解析失败：把具体原因交给界面，原文仍留在用户的对话里 */
  if (!parsed.ok || !parsed.envelope) {
    return {
      status: 'error',
      error: parsed.error ?? {
        code: 'parse_failed',
        message: '模型没有返回可用的结构化记录，请换一句更具体的话再试。',
        retryable: false,
      },
    };
  }

  const envelope = parsed.envelope;

  /* ⑥ 计划：未来动作不写成历史记录，交给待办 */
  const modelPlans = (envelope.followUps ?? [])
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter((x) => x.length > 0);

  // 模型漏给 followUps 时，从原文里捞明确表达的未来动作兜底（问句/闲聊不捞）
  const plans =
    modelPlans.length > 0 || (envelope.intent !== 'record' && envelope.intent !== 'plan')
      ? modelPlans
      : extractFuturePlans(input.text);
  if (envelope.intent === 'plan') {
    return plans.length > 0
      ? { status: 'planned', plans }
      : { status: 'not_a_record', intent: envelope.intent };
  }
  if (envelope.intent !== 'record') {
    return { status: 'not_a_record', intent: envelope.intent };
  }

  /* ⑦ 没有任何可用记录 */
  if (envelope.records.length === 0) {
    return {
      status: 'error',
      error: {
        code: 'parse_failed',
        message:
          parsed.rejected.length > 0
            ? `识别出的内容没有通过校验：${parsed.rejected.map((r) => r.reason).slice(0, 3).join('；')}`
            : '没有识别出可记录的条目，请补充时间、事项或数量。',
        retryable: false,
      },
    };
  }

  // 每条记录可以有自己的域；一条都判不出来就不写入错误板块
  const hasDomain = envelope.records.some(
    (r) => (r.domain ?? envelope.domain) !== 'unknown',
  );
  if (!hasDomain) {
    return {
      status: 'error',
      error: {
        code: 'parse_failed',
        message: '无法判断这段话属于哪个板块，请说明是训练、学习、阅读还是其他事项。',
        retryable: false,
      },
    };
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
    // 模型不给标题时兜一个 —— 界面上的「未命名」就是这么来的
    const title = (restored.title ?? '').trim() || fallbackTitle(restored.kind, payload);

    // 用最终落库的全部文本重新扫一遍，判定才算数（payload 里的字符串也要扫）
    const scan = redact(
      [title, note ?? '', ...stringValues(payload)].join(' '),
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
    const needsReview = needsReviewOf(restored);

    const inserted = await insertRecord(db, {
      userId,
      domain,
      kind: restored.kind,
      occurredAt,
      title,
      note,
      payload,
      confidence: restored.confidence,
      needsReview,
      verdict,
      policyVersion: POLICY_VERSION,
      source: 'ai',
      // 这一层自己写变更日志（带批次 hlc），避免重复记两条
      skipChangeLog: true,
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
        title,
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
      title,
      level: verdict.level,
      sendMode: verdict.sendMode,
      needsReview,
    });

    // 抽实体、建「记录 ↔ 实体」的边 —— 失败不阻断落库，下次回填会补
    try {
      await indexRecord(db, {
        userId,
        recordId: inserted.id,
        domain,
        payload,
        title,
        note,
      });
    } catch {
      /* 忽略 */
    }
  }

  return {
    status: 'stored',
    records: stored,
    clarifications: envelope.clarifications.slice(0, 2),
    degrade: parsed.degrade,
    usage: parsed.usage,
    latencyMs: parsed.latencyMs,
    rejected: parsed.rejected,
    hlc: currentHlc,
    placeholderMap: map,
    plans,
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