/**
 * 叙述 → 结构化（§16.3、§16.4）。
 *
 * 输入已经脱敏过的文本，输出解析信封。
 * 域内字段不符合 schema 的记录不会被静默丢弃 —— 它们进 rejected，
 * 由上层直接把具体原因提示给用户。
 */

import { DOMAIN_FIELD_SCHEMAS, ENVELOPE_SCHEMA, buildExtractionSchema } from './schemas/envelope';
import { buildInstructions, wrapUserText } from './prompt';
import { validate } from '@/lib/json/validate';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import type {
  DegradeLevel,
  JSONSchema,
  LLMError,
  LLMProvider,
  StructuredResult,
  Usage,
} from '@/lib/providers/types';
import type { EnvelopeRecord, ParseEnvelope } from './schemas/envelope';

export interface ParseNarrationInput {
  provider: LLMProvider;
  model: string;
  /** 已脱敏的文本 */
  text: string;
  /** 已知域时锁定 schema，能显著提高准确率 */
  domain?: Domain;
  maxTokens?: number;
  /** 一次记录解析的总预算，避免多级降级把等待时间叠加到几分钟 */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface RejectedRecord {
  record: unknown;
  reason: string;
}

export interface ParseOutcome {
  ok: boolean;
  envelope?: ParseEnvelope;
  /** 信封合法但域内字段不合法的记录 */
  rejected: RejectedRecord[];
  /** 实际生效的抽取级别 */
  degrade: DegradeLevel;
  usage?: Usage;
  latencyMs: number;
  error?: LLMError;
  /** 原始响应，供错误排查使用 */
  raw: string;
}

const KNOWN_DOMAINS = new Set<string>(Object.keys(DOMAIN_KINDS));

/**
 * 解析一段叙述。
 *
 * 流程：构建 schema → 调 Provider 的降级链 → 校验信封 →
 * 逐条校验域内字段 → 归一化。
 */
export async function parseNarration(
  input: ParseNarrationInput,
): Promise<ParseOutcome> {
  const schema: JSONSchema = input.domain
    ? buildExtractionSchema(input.domain)
    : ENVELOPE_SCHEMA;

  const budgetMs = input.timeoutMs ?? 30_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), budgetMs);
  const onExternalAbort = () => ctrl.abort();
  input.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let result: StructuredResult<ParseEnvelope>;
  let raceTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    // AbortController 负责取消真正的网络请求；Promise.race 负责即使某个
    // 中转站不响应取消，也不让 UI 一直停在「思考中」。
    result = await Promise.race([
      input.provider.parseStructured<ParseEnvelope>({
        model: input.model,
        instructions: buildInstructions({ domain: input.domain }),
        input: wrapUserText(input.text),
        schema,
        maxTokens: input.maxTokens ?? 1600,
        signal: ctrl.signal,
      }),
      new Promise<StructuredResult<ParseEnvelope>>((resolve) => {
        raceTimer = setTimeout(() => {
          ctrl.abort();
          resolve({
            value: null,
            level: 'review',
            raw: '',
            latencyMs: budgetMs,
            error: {
              code: 'timeout',
              message: `这次解析超过 ${Math.round(budgetMs / 1000)} 秒仍未完成，请稍后重试或换一个解析模型。`,
              retryable: true,
            },
          });
        }, budgetMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (raceTimer) clearTimeout(raceTimer);
    input.signal?.removeEventListener('abort', onExternalAbort);
    ctrl.abort();
  }

  const base = {
    degrade: result.level,
    usage: result.usage,
    latencyMs: result.latencyMs,
    raw: result.raw,
  };

  if (result.value === null) {
    return {
      ok: false,
      rejected: [],
      error: result.error,
      ...base,
    };
  }

  const normalized = normalizeEnvelope(result.value, input.domain);
  return {
    ok: normalized.envelope !== undefined,
    envelope: normalized.envelope,
    rejected: normalized.rejected,
    ...base,
  };
}

/**
 * 归一化信封：补默认值、丢弃非法记录、逐条校验域内字段。
 */
export function normalizeEnvelope(
  raw: ParseEnvelope,
  lockedDomain?: Domain,
): { envelope?: ParseEnvelope; rejected: RejectedRecord[] } {
  const rejected: RejectedRecord[] = [];

  const domain = lockedDomain ?? raw.domain;
  const resolvedDomain =
    typeof domain === 'string' && KNOWN_DOMAINS.has(domain)
      ? (domain as Domain)
      : 'unknown';

  const records: EnvelopeRecord[] = [];

  for (const item of raw.records ?? []) {
    const rec = item as EnvelopeRecord;

    // 每条记录可以有自己的域 —— 一句话里可能有好几件事
    const own = typeof rec.domain === 'string' && KNOWN_DOMAINS.has(rec.domain)
      ? (rec.domain as Domain)
      : null;
    const recDomain = lockedDomain ?? own ?? resolvedDomain;

    // kind 必须是该域的已知取值 —— 不认识的当作模型臆造
    if (recDomain !== 'unknown' && !DOMAIN_KINDS[recDomain].includes(rec.kind)) {
      rejected.push({ record: rec, reason: `未知的 kind：${rec.kind}` });
      continue;
    }

    if (recDomain !== 'unknown') {
      const checked = validate(rec.fields ?? {}, DOMAIN_FIELD_SCHEMAS[recDomain]);
      if (!checked.ok) {
        rejected.push({
          record: rec,
          reason: `域内字段不合法：${checked.errors.slice(0, 3).join('; ')}`,
        });
        continue;
      }
    }

    records.push({
      ...rec,
      domain: recDomain === 'unknown' ? undefined : recDomain,
      fields: rec.fields ?? {},
      confidence: clamp01(rec.confidence),
      entities: rec.entities ?? [],
    });
  }

  const envelope: ParseEnvelope = {
    intent: raw.intent === 'query' || raw.intent === 'plan' || raw.intent === 'meta'
      ? raw.intent
      : 'record',
    // 信封级的域只是「主要那个」；一条都没有时退回 unknown
    domain:
      resolvedDomain !== 'unknown'
        ? resolvedDomain
        : records.find((r) => r.domain)?.domain ?? 'unknown',
    confidence: clamp01(raw.confidence),
    records,
    clarifications: Array.isArray(raw.clarifications) ? raw.clarifications : [],
    followUps: Array.isArray(raw.followUps) ? raw.followUps : [],
  };

  return { envelope, rejected };
}

function clamp01(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}