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
import { coerceFieldValue, isSubjectField, normalizeSubjectName } from './normalize-values';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import { DOMAIN_META, labelOf } from '@/lib/local/presentation';
import { kindLabel } from '@/lib/domain/kind-labels';
import type {
  DegradeLevel,
  JSONSchema,
  LLMError,
  LLMProvider,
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
  /** 用户历史的分类习惯（已脱敏），作为先验拼进提示词 */
  prior?: string;
  /** 双跑投票：两次解析，结果不一致就把整批标成待确认（成本翻倍） */
  vote?: boolean;
  maxTokens?: number;
  /**
   * 外部取消（用户点「取消」、切会话、离开页面）。
   * 这里不设总时长上限：慢模型常常 30 秒后才开始出结果，
   * 硬截断会把本来能成的解析判死。单次请求仍有 provider 自己的 timeout_ms。
   */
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
  /** 实际调用模型的次数（1 或 2）—— 修复重试时是 2 */
  attempts: number;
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

  const call = (instructions: string) =>
    input.provider.parseStructured<ParseEnvelope>({
      model: input.model,
      instructions,
      input: wrapUserText(input.text),
      schema,
      maxTokens: input.maxTokens ?? 2048,
      signal: input.signal,
    });

  /**
   * 双跑投票：同一段解析两次。两次给出的「域 + kind」多重集合不一致时，
   * 说明模型自己也不稳 —— 整批标成待确认，让用户看一眼，而不是赌其中一次。
   */
  async function vote(): Promise<ParseOutcome> {
    const instructions = buildInstructions({ domain: input.domain, prior: input.prior });
    const [a, b] = await Promise.all([call(instructions), call(instructions)]);

    const first = a.value ? normalizeEnvelope(a.value, input.domain) : null;
    const base = {
      degrade: a.level,
      usage: sumUsage(a.usage, b.usage),
      latencyMs: a.latencyMs + b.latencyMs,
      raw: a.raw,
      attempts: 2,
    };

    if (!first?.envelope) {
      return { ok: false, rejected: first?.rejected ?? [], error: a.error, ...base };
    }

    const second = b.value ? normalizeEnvelope(b.value, input.domain) : null;
    const agree = second?.envelope ? sameShape(first.envelope, second.envelope) : false;

    return {
      ok: true,
      envelope: agree
        ? first.envelope
        : {
            ...first.envelope,
            records: first.envelope.records.map((r) => ({ ...r, needsReview: true })),
          },
      rejected: first.rejected,
      ...base,
    };
  }

  if (input.vote && !input.signal?.aborted) return vote();

  const result = await call(buildInstructions({ domain: input.domain, prior: input.prior }));

  const base = {
    degrade: result.level,
    usage: result.usage,
    latencyMs: result.latencyMs,
    raw: result.raw,
    attempts: 1,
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

  /*
   * 一次修复重试。
   *
   * 只在「信封本身合法、但有条目没通过字段校验」时触发 —— 那是模型懂了任务、
   * 只是某个字段写错，把错误告诉它再问一遍命中率最高。整段解析失败不重试，
   * 那种情况重问一遍通常还是错，只是多花一次钱。
   */
  if (normalized.rejected.length > 0 && !input.signal?.aborted) {
    const retry = await call(
      buildInstructions({ domain: input.domain, prior: input.prior }) + repairFeedback(normalized.rejected),
    ).catch(() => null);

    if (retry?.value) {
      const second = normalizeEnvelope(retry.value, input.domain);
      if (better(normalized, second)) {
        return {
          ok: second.envelope !== undefined,
          envelope: second.envelope,
          rejected: second.rejected,
          degrade: retry.level,
          usage: retry.usage,
          latencyMs: result.latencyMs + retry.latencyMs,
          raw: retry.raw,
          attempts: 2,
        };
      }
    }
  }

  return {
    ok: normalized.envelope !== undefined,
    envelope: normalized.envelope,
    rejected: normalized.rejected,
    ...base,
  };
}

/** 第二次结果什么时候算更好：先看通过校验的条数，再看被拒的条数 */
function better(
  first: { envelope?: ParseEnvelope; rejected: RejectedRecord[] },
  second: { envelope?: ParseEnvelope; rejected: RejectedRecord[] },
): boolean {
  const valid1 = first.envelope?.records.length ?? 0;
  const valid2 = second.envelope?.records.length ?? 0;
  if (valid2 !== valid1) return valid2 > valid1;
  return second.rejected.length < first.rejected.length;
}

/**
 * 把「上一次哪些记录没通过」告诉模型。
 *
 * 只放我们自己生成的错误文案，不回传用户原文 —— 反馈区块不该成为新的注入面。
 */
function repairFeedback(rejected: RejectedRecord[]): string {
  const lines = rejected.slice(0, 5).map((r) => `· ${r.reason}`);
  return [
    '',
    '【上一次的输出有问题】',
    '下面这些记录没有通过字段校验：',
    ...lines,
    '请重新输出完整 JSON：修掉上面这些问题，已经正确的记录保持原样。',
    '仍然无法确定的可选字段就省略，不要为了通过校验而编造数值。',
  ].join('\n');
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
      // 模型常用同义名（duration / price）。先抢救成真实字段，再校验；
      // 多余字段并入备注，而不是把整条记录扔掉。
      const rescued = rescueFields(recDomain, rec.fields ?? {});
      const checked = validate(rescued.fields, DOMAIN_FIELD_SCHEMAS[recDomain]);
      if (!checked.ok) {
        rejected.push({
          record: rec,
          reason: `${DOMAIN_META[recDomain].label}·${kindLabel(rec.kind)}：${explainFieldErrors(
            recDomain,
            checked.errors,
          )}`,
        });
        continue;
      }
    }

    const rescuedFields =
      recDomain === 'unknown'
        ? { fields: rec.fields ?? {}, rescued: [], dropped: [] }
        : rescueFields(recDomain, rec.fields ?? {});

    records.push({
      ...rec,
      domain: recDomain === 'unknown' ? undefined : recDomain,
      fields: rescuedFields.fields,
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
/**
 * 把 ajv 的英文断言翻成人话。
 *
 * 原来直接抛 `/ must have required property 'amount'`，用户看不出是哪条、缺什么。
 * 这里带上前面的「板块·类型」，字段名同时给中文与原始名。
 */
export function explainFieldErrors(domain: Domain, errors: string[]): string {
  const parts: string[] = [];

  for (const raw of errors.slice(0, 4)) {
    const required = raw.match(/must have required property '([^']+)'/);
    if (required) {
      parts.push(`缺少「${labelOf(domain, required[1])}」（${required[1]}）`);
      continue;
    }

    const extra = raw.match(/must NOT have additional properties（([^）]+)）/);
    if (extra) {
      parts.push(`多出不认识的字段「${extra[1]}」`);
      continue;
    }

    const type = raw.match(/\/fields\/([^ ]+) must be (\w+)/);
    if (type) {
      parts.push(`「${labelOf(domain, type[1])}」应为 ${type[2]}`);
      continue;
    }

    if (/must NOT have additional properties/.test(raw)) {
      parts.push('有多出不认识的字段');
      continue;
    }

    parts.push(raw.replace(/^\/\s*/, '').trim());
  }

  return parts.join('；');
}

/**
 * 字段名抢救。
 *
 * 模型经常把 `durationMin` 写成 `duration`、把 `amount` 写成 `price`。
 * 这些都是同一个事实，只是名字不对 —— 直接判整条记录非法太浪费。
 * 这里做三件事：同义名映射、保留 schema 认识的字段、把多的并进备注。
 */
const FIELD_SYNONYMS: Record<string, string[]> = {
  durationMin: ['duration', 'duration_min', 'durationMinutes', 'minutes', 'min', '时长'],
  distanceKm: ['distance', 'distance_km', 'km', 'distanceKm', '距离'],
  amount: ['price', 'cost', 'money', 'spent', '花费', '价格', '金额'],
  pages: ['page', 'pagesRead', 'readPages', '页数'],
  weightKg: ['weight', 'kg', 'weight_kg', '体重'],
  sleepHours: ['sleep', 'sleep_hours', 'hours', '睡眠时长'],
  rating: ['score', 'stars', '评分'],
  note: ['notes', 'remark', '备注'],
};

const SYNONYM_OF = new Map<string, string>();
for (const [real, names] of Object.entries(FIELD_SYNONYMS)) {
  for (const n of names) SYNONYM_OF.set(n.toLowerCase(), real);
}

export function rescueFields(
  domain: Domain,
  raw: Record<string, unknown>,
): { fields: Record<string, unknown>; rescued: string[]; dropped: string[] } {
  const schema = DOMAIN_FIELD_SCHEMAS[domain];
  const allowed = new Set(Object.keys(schema?.properties ?? {}));
  const fields: Record<string, unknown> = {};
  const rescued: string[] = [];
  const dropped: string[] = [];

  for (const [key, value] of Object.entries(raw)) {
    const target = allowed.has(key) ? key : SYNONYM_OF.get(key.toLowerCase());
    if (target && allowed.has(target) && fields[target] === undefined) {
      if (target !== key) rescued.push(`${key}→${target}`);
      // 「半小时」「五公里」「1.2万」这类写法在本地换算，不问模型第二次
      const coerced = coerceFieldValue(target, value);
      // 书名/技能名/地名的写法归一，避免同一主体在库里裂成几条
      const final =
        typeof coerced === 'string' && isSubjectField(target)
          ? normalizeSubjectName(coerced)
          : coerced;
      if (final !== value) rescued.push(`${key}：${String(value)}→${String(final)}`);
      fields[target] = final;
      continue;
    }
    dropped.push(key);
  }

  // 多余字段不丢：并进备注，原文还在
  if (dropped.length > 0 && allowed.has('note')) {
    const extra = dropped
      .map((k) => `${k}：${String(JSON.stringify(raw[k])).replace(/^"|"$/g, '')}`)
      .join('；');
    const base = typeof fields.note === 'string' ? fields.note : '';
    fields.note = base ? `${base}（${extra}）` : `（${extra}）`;
  }

  return { fields, rescued, dropped };
}

/** 两次解析的「域 + kind」是否一致（多重集合，顺序无关） */
function sameShape(a: ParseEnvelope, b: ParseEnvelope): boolean {
  const key = (e: ParseEnvelope) =>
    e.records.map((r) => `${r.domain ?? ''}/${r.kind}`).sort().join('|');
  return key(a) === key(b);
}

function sumUsage(a?: Usage, b?: Usage): Usage | undefined {
  if (!a && !b) return undefined;
  return {
    inputTokens: (a?.inputTokens ?? 0) + (b?.inputTokens ?? 0) || undefined,
    outputTokens: (a?.outputTokens ?? 0) + (b?.outputTokens ?? 0) || undefined,
  };
}
