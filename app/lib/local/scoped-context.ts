/**
 * 按信任等级裁剪要发给模型的数据。
 *
 * 需求分析走 `capture()` 流水线，脱敏、评估、审计三道都在里面；
 * AI 对话这条路径以前是把记录原文直接塞进提示词 —— 信任等级对它完全无效。
 * 这一节把同一套判定接到对话上。
 *
 * 两层判定（依据 §25.4）：
 *
 *   记录级闸门 —— 私密标记 / 含他人姓名 → 整条不发。这是硬边界，
 *                  不管等级多松都不发，连聚合统计都不参与。
 *
 *   记录的外发档位 —— 等级给上限（trusted → masked，semi/untrusted → numbers），
 *                  内容可以把它改严：
 *                    带聚合类指标（如 state.mood）→ aggregate
 *
 * 三种处理：
 *
 *   masked   —— 发脱敏后的整条（自由文本脱敏；结构化字段按各自声明发）
 *   numbers  —— 只发数值与分类标签，一个字的身份信息都不带
 *   aggregate —— 单条记录本身不发，改由域级统计量代替
 *                （按 §24：服务商在留存期内无法据此重建逐条序列）
 *
 * 与 `evaluate()` 的差别只有一处：**记录级 aggregate 触发时，
 * 不是丢弃整条，而是转入统计量通道**。理由见 §53。
 */

import { redact, PlaceholderMap, deriveSalt, type TermEntry } from '@/lib/redact';
import { evaluate } from '@/lib/sensitivity/evaluate';
import { DOMAIN_POLICIES } from '@/lib/sensitivity/policy';
import { collectValues } from '@/lib/domain/path';
import type { DomainPolicy, SendMode } from '@/lib/sensitivity/types';
import type { TrustTier } from '@/lib/providers/types';
import type { Domain } from '@/lib/domain/types';
import type { RecordRow } from '@/lib/db/records';

import { payloadOf } from './derive';
import { DOMAIN_META, ENUM_LABEL, labelOf } from './presentation';

const DEFAULT_PER_DOMAIN = 12;
/** 每个域最多扫描多少条 —— 被挡下的记录会往后顺延，这个上限防止全库扫 */
const SCAN_FACTOR = 5;
/** 一个分组少于这么多条就不单独列，避免服务商从单条记录反推 */
const MIN_GROUP = 3;

export interface ScopedContext {
  /** 发给模型的那段文本 */
  text: string;
  /** 实际发出的记录条数 */
  included: number;
  /** 整条被挡下的条数（私密 / 含他人姓名） */
  withheld: number;
  /** 转入统计量通道的记录条数 */
  aggregated: number;
  /** 各档位计数 */
  counts: { masked: number; numbers: number; aggregate: number; none: number };
  /** 本次实际使用的档位（写审计用） */
  mode: SendMode;
  /** 脱敏命中数 —— 只有类型与数量，不含值 */
  maskedCounts: Record<string, number>;
  /** 统计量通道的每一行 */
  aggregates: string[];
}

export interface ScopedContextInput {
  records: RecordRow[];
  /** 当前接入点的信任等级 */
  tier: TrustTier;
  /** 接入点 ID —— 决定占位符映射（按接入点分盐） */
  providerId: string;
  userTerms?: TermEntry[];
  /** 含他人姓名的记录一律不发（默认开） */
  thirdPartyNamePolicy?: 'none' | 'keep';
  /** 心理状态类记录一律聚合（默认开） */
  aggregatePsychState?: boolean;
  /** 每个域最多发多少条 */
  perDomain?: number;
  placeholderMap?: PlaceholderMap;
}

export function buildScopedContext(input: ScopedContextInput): ScopedContext {
  const perDomain = input.perDomain ?? DEFAULT_PER_DOMAIN;
  const map = input.placeholderMap ?? new PlaceholderMap(deriveSalt(input.providerId));
  const textAllowed = input.tier === 'trusted';

  const counts = { masked: 0, numbers: 0, aggregate: 0, none: 0 };
  const maskedCounts: Record<string, number> = {};
  let included = 0;
  let withheld = 0;
  let aggregated = 0;

  const groups = new Map<string, RecordRow[]>();
  for (const r of input.records) {
    const list = groups.get(r.domain) ?? [];
    list.push(r);
    groups.set(r.domain, list);
  }

  const sections: string[] = [];
  const aggregateLines: string[] = [];

  for (const [domain, list] of groups) {
    const policy = DOMAIN_POLICIES[domain as Domain];
    const sorted = [...list].sort((a, b) => timeOf(b) - timeOf(a));
    const lines: string[] = [];
    const buckets = new Map<string, Bucket>();
    let scanned = 0;

    for (const r of sorted) {
      if (lines.length >= perDomain) break;
      if (scanned >= perDomain * SCAN_FACTOR) break;
      scanned += 1;

      const payload = payloadOf(r);
      const raw = rawLine(r, policy);
      const red = redact(raw, {
        providerId: input.providerId,
        map,
        userTerms: input.userTerms,
      });
      for (const [k, n] of Object.entries(red.counts)) {
        maskedCounts[k] = (maskedCounts[k] ?? 0) + n;
      }

      const verdict = evaluate({
        domain: r.domain as Domain,
        payload,
        note: r.note,
        source: { type: 'manual' },
        providerTier: input.tier,
        redact: { counts: red.counts, personCount: red.personCount },
        isPrivate: r.private,
        thirdPartyNamePolicy: input.thirdPartyNamePolicy,
        aggregatePsychState: input.aggregatePsychState,
      });

      // 硬边界：私密 / 含他人姓名 → 整条不发，统计量通道也不参与
      if (verdict.sendMode === 'none') {
        counts.none += 1;
        withheld += 1;
        continue;
      }

      // 聚合档：单条记录本身不发，转入统计量通道
      if (verdict.sendMode === 'aggregate') {
        counts.aggregate += 1;
        aggregated += 1;
        const key = groupKeyOf(r, policy);
        const bucket = buckets.get(key) ?? { key, count: 0, fields: new Map() };
        bucket.count += 1;
        if (policy) {
          for (const f of policy.fields) {
            if (f.sendMode === 'masked') continue; // 身份类字段不参与统计
            const vals = collectValues(payload, f.path).filter(
              (v): v is number => typeof v === 'number' && Number.isFinite(v),
            );
            if (vals.length === 0) continue;
            bucket.fields.set(f.path, [...(bucket.fields.get(f.path) ?? []), ...vals]);
          }
        }
        buckets.set(key, bucket);
        continue;
      }

      const line = textAllowed
        ? maskedLine(r, policy, input)
        : numbersLine(r, policy);
      if (!line) continue;

      lines.push(line);
      included += 1;
      counts[textAllowed ? 'masked' : 'numbers'] += 1;
    }

    if (lines.length > 0) {
      const label = DOMAIN_META[domain as Domain]?.label ?? domain;
      const more = sorted.length - lines.length;
      sections.push(
        `【${label}】共 ${sorted.length} 条${more > 0 ? `，以下是最近 ${lines.length} 条` : ''}\n${lines.join('\n')}`,
      );
    }

    aggregateLines.push(...bucketLines(domain, policy, buckets, textAllowed));
  }

  const parts: string[] = [];
  if (sections.length > 0) parts.push(sections.join('\n\n'));
  if (aggregateLines.length > 0) {
    parts.push(`【聚合统计】（只给统计量，不含单条记录）\n${aggregateLines.join('\n')}`);
  }

  return {
    text: parts.length > 0 ? parts.join('\n\n') : '（没有可以发送的记录）',
    included,
    withheld,
    aggregated,
    counts,
    mode: textAllowed && counts.masked > 0 ? 'masked' : 'numbers',
    maskedCounts,
    aggregates: aggregateLines,
  };
}

/* ------------------------------------------------------------------ */

interface Bucket {
  /** 分组键（准标识符的值）—— 空串表示不分组 */
  key: string;
  count: number;
  /** 字段路径 → 数值 */
  fields: Map<string, number[]>;
}

function timeOf(r: RecordRow): number {
  return new Date(r.occurred_at as unknown as string).getTime();
}

function dayLabel(r: RecordRow): string {
  const d = new Date(r.occurred_at as unknown as string);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

/**
 * 判定用的整行 —— 脱敏命中统计与他人姓名都从它上面取。
 */
function rawLine(r: RecordRow, policy: DomainPolicy | undefined): string {
  const bits: string[] = [];
  if (policy) {
    for (const f of policy.fields) {
      const vals = collectValues(payloadOf(r), f.path);
      if (vals.length === 0) continue;
      bits.push(`${labelOf(r.domain, f.path)} ${fmtValues(r.domain, f.path, vals)}`);
    }
  }
  const title = r.title ? String(r.title) : '';
  const note = r.note ? String(r.note) : '';
  return [
    `- ${dayLabel(r)}`,
    title,
    bits.length > 0 ? `（${bits.join('，')}）` : '',
    note ? `— ${note}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * trusted 档的单条 —— 自由文本脱敏，结构化字段按各自声明发。
 *
 * 结构化字段已经由策略逐个定过级别与外发档位（§25.2），再套一层脱敏
 * 会把「masked 档可以发文本」变成「发了也认不出来」—— 城市名会变成
 * [PII_LOC_1]，助手就成了瞎子。只有身份类字段（人名、机构）额外脱敏。
 */
function maskedLine(
  r: RecordRow,
  policy: DomainPolicy | undefined,
  input: ScopedContextInput,
): string {
  const map = input.placeholderMap ?? new PlaceholderMap(deriveSalt(input.providerId));
  const payload = payloadOf(r);

  const plain: string[] = [];
  const sensitive: string[] = [];

  if (policy) {
    for (const f of policy.fields) {
      const vals = collectValues(payload, f.path);
      if (vals.length === 0) continue;

      if (f.freeTextCarrier) {
        sensitive.push(`${labelOf(r.domain, f.path)} ${vals.map(String).join('；')}`);
        continue;
      }
      // 身份类字段单独脱敏；其余结构化字段按策略原样发
      if (f.redact === 'person' || f.redact === 'org') {
        sensitive.push(`${labelOf(r.domain, f.path)} ${vals.map(String).join('、')}`);
        continue;
      }
      plain.push(`${labelOf(r.domain, f.path)} ${fmtValues(r.domain, f.path, vals)}`);
    }
  }

  const parts: string[] = [];
  if (plain.length > 0) parts.push(`（${plain.join('，')}）`);
  if (sensitive.length > 0) {
    const red = redact(sensitive.join('，'), {
      providerId: input.providerId,
      map,
      userTerms: input.userTerms,
    });
    parts.push(`（${red.text}）`);
  }
  if (r.note) {
    const red = redact(String(r.note), {
      providerId: input.providerId,
      map,
      userTerms: input.userTerms,
    });
    parts.push(`— ${red.text}`);
  }

  const body = parts.join(' ').trim();
  return `- ${dayLabel(r)} ${r.title ?? ''} ${body}`.trim();
}

/**
 * semi / untrusted 档的单条 —— 只发数值与分类标签。
 *
 * 标题、备注、人名地名一概不发；但 payload 里的枚举字段（跑步 / 旅行 / 在读）
 * 是分类标签，可以发，模型才知道这批数字是什么。
 */
function numbersLine(r: RecordRow, policy: DomainPolicy | undefined): string {
  if (!policy) return '';

  const bits: string[] = [];
  for (const f of policy.fields) {
    if (f.sendMode !== 'numbers') continue;
    if (f.freeTextCarrier) continue;
    const vals = collectValues(payloadOf(r), f.path);
    if (vals.length === 0) continue;
    const text = fmtValues(r.domain, f.path, vals, true);
    if (text) bits.push(`${labelOf(r.domain, f.path)} ${text}`);
  }

  if (bits.length === 0) return '';
  return `- ${dayLabel(r)}（${bits.join('，')}）`;
}

/** 字段值 → 文本。数组只取原始类型，嵌套对象不带。 */
function fmtValues(
  domain: string,
  path: string,
  values: unknown[],
  plainOnly = false,
): string {
  const label = ENUM_LABEL[`${domain}.${path}`];

  const parts: string[] = [];
  for (const v of values) {
    if (typeof v === 'number') parts.push(String(v));
    else if (typeof v === 'boolean') parts.push(v ? '是' : '否');
    else if (typeof v === 'string') parts.push(label?.[v] ?? v);
    else if (plainOnly) continue;
    else if (Array.isArray(v)) {
      const inner = v.filter((x) => typeof x !== 'object').map((x) => String(x));
      if (inner.length > 0) parts.push(inner.join('、'));
    }
  }
  return parts.join('、');
}

/** 分组键 —— 域的第一个准标识符（城市名、账户名） */
function groupKeyOf(r: RecordRow, policy: DomainPolicy | undefined): string {
  if (!policy || policy.quasiIdentifiers.length === 0) return '';
  const path = policy.quasiIdentifiers[0];
  const v = collectValues(payloadOf(r), path)[0];
  return typeof v === 'string' ? v : '';
}

/**
 * 统计量通道 —— 每个分组一行。
 *
 * 分组行始终给（分组键是 'masked' 档字段，等级够就能发），
 * 但**聚合档字段在样本不足时不给统计量** —— 一个只有一条记录的分组，
 * 它的「花费 均值」等于把那一条记录原样发出去。
 */
function bucketLines(
  domain: string,
  policy: DomainPolicy | undefined,
  buckets: Map<string, Bucket>,
  textAllowed: boolean,
): string[] {
  if (buckets.size === 0) return [];

  const domainLabel = DOMAIN_META[domain as Domain]?.label ?? domain;

  // 文本档位不够时，分组键是身份类字段不能发 —— 整域合成一行
  if (!textAllowed) {
    const merged: Bucket = { key: '', count: 0, fields: new Map() };
    for (const b of buckets.values()) {
      merged.count += b.count;
      for (const [path, values] of b.fields) {
        merged.fields.set(path, [...(merged.fields.get(path) ?? []), ...values]);
      }
    }
    return [bucketLine(domain, domainLabel, '', merged, policy)];
  }

  const lines: string[] = [];
  for (const bucket of buckets.values()) {
    lines.push(bucketLine(domain, domainLabel, bucket.key, bucket, policy));
  }
  return lines;
}

/** 一个分组的统计量行 */
function bucketLine(
  domain: string,
  domainLabel: string,
  key: string,
  bucket: Bucket,
  policy: DomainPolicy | undefined,
): string {
  const head = key ? `${domainLabel} · ${key}：${bucket.count} 条` : `${domainLabel}：${bucket.count} 条`;
  const parts: string[] = [head];

  for (const [path, values] of bucket.fields) {
    const field = policy?.fields.find((f) => f.path === path);
    // 聚合档字段样本不足 → 不给统计量（一条记录的「均值」就是那条记录）
    if (field?.sendMode === 'aggregate' && values.length < MIN_GROUP) continue;

    const unit = field?.unit ?? '';
    const sum = values.reduce((a, b) => a + b, 0);
    parts.push(
      `${labelOf(domain, path)} 均值 ${round(sum / values.length)}${unit}（最小 ${round(
        Math.min(...values),
      )}，最大 ${round(Math.max(...values))}）`,
    );
  }

  return parts.join('，');
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
