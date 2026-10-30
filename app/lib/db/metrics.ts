/**
 * 指标读写 —— L2 跨域相关性的地基（§14.3）。
 *
 * 所有域的"可量化维度"都往 metric_value 再写一份，于是睡眠、情绪、
 * 训练量、支出、熟练度变成同构的时间序列，跨域相关性分析直接在这张表上跑。
 */

import type { DbClient } from './client';
import { policyOf } from '@/lib/sensitivity/policy';
import { slugify } from '@/lib/domain/slug';
import type { Domain } from '@/lib/domain/types';

export interface MetricSample {
  key: string;
  value: number;
  unit: string | null;
}

/**
 * 按路径从 payload 取值，路径支持 'a.b' 与 'a[].c'。
 * 返回数组（数组字段会展开成多个值）。
 */
export function collectValues(payload: unknown, path: string): unknown[] {
  let current: unknown[] = [payload];
  for (const part of path.split('.')) {
    const isArray = part.endsWith('[]');
    const key = isArray ? part.slice(0, -2) : part;
    const next: unknown[] = [];
    for (const c of current) {
      if (c === null || typeof c !== 'object') continue;
      const v = (c as Record<string, unknown>)[key];
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) next.push(...v);
      else next.push(v);
    }
    current = next;
  }
  return current;
}

/** 替换模板里的 {field}，值做 slug 化以保证指标键稳定 */
export function resolveTemplate(
  template: string,
  payload: Record<string, unknown>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = payload[key];
    if (v === undefined || v === null) return '';
    return slugify(String(v));
  });
}

/**
 * 从一份 payload 里解析出要写入 metric_value 的样本。
 * 只有策略里声明了 metricKey / metricKeyTemplate 的字段才会产生指标。
 */
export function metricSamplesFor(
  domain: Domain,
  payload: Record<string, unknown>,
): MetricSample[] {
  const policy = policyOf(domain);
  const out: MetricSample[] = [];

  for (const f of policy.fields) {
    const key =
      f.metricKey ??
      (f.metricKeyTemplate
        ? resolveTemplate(f.metricKeyTemplate, payload)
        : undefined);
    if (!key) continue;

    for (const raw of collectValues(payload, f.path)) {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      const unit = f.unitFrom
        ? ((payload[f.unitFrom] as string | undefined) ?? null)
        : (f.unit ?? null);
      out.push({ key, value: raw, unit });
    }
  }
  return out;
}

/** 写入一条记录产生的所有指标 */
export async function writeRecordMetrics(
  db: DbClient,
  args: {
    userId: string;
    recordId: string;
    domain: Domain;
    payload: Record<string, unknown>;
    occurredAt: Date;
  },
): Promise<MetricSample[]> {
  const samples = metricSamplesFor(args.domain, args.payload);
  if (samples.length === 0) return [];

  for (const s of samples) {
    await db.query(
      `insert into metric_value
         (user_id, metric_key, occurred_at, value, unit, record_id)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id, metric_key, occurred_at, record_id)
       do update set value = excluded.value, unit = excluded.unit`,
      [
        args.userId,
        s.key,
        args.occurredAt,
        s.value,
        s.unit,
        args.recordId,
      ],
    );
  }
  return samples;
}

export interface SeriesPoint {
  t: string;
  v: number;
}

/** 取一条指标的时间序列 */
export async function querySeries(
  db: DbClient,
  args: {
    userId: string;
    metricKey: string;
    from?: Date;
    to?: Date;
  },
): Promise<SeriesPoint[]> {
  const rows = await db.query<{ t: string | Date; v: number }>(
    `select occurred_at as t, value as v
       from metric_value
      where user_id = $1
        and metric_key = $2
        and ($3::timestamptz is null or occurred_at >= $3)
        and ($4::timestamptz is null or occurred_at <  $4)
      order by occurred_at`,
    [args.userId, args.metricKey, args.from ?? null, args.to ?? null],
  );
  return rows.map((r) => ({
    t: r.t instanceof Date ? r.t.toISOString() : String(r.t),
    v: Number(r.v),
  }));
}

export interface MetricAggregate {
  count: number;
  avg: number | null;
  sum: number | null;
  min: number | null;
  max: number | null;
}

/** 聚合统计（回顾与叙事用；数字必须由程序算，§D6） */
export async function aggregateMetric(
  db: DbClient,
  args: {
    userId: string;
    metricKey: string;
    from?: Date;
    to?: Date;
  },
): Promise<MetricAggregate> {
  const rows = await db.query<{
    count: string;
    avg: string | null;
    sum: string | null;
    min: string | null;
    max: string | null;
  }>(
    `select count(*)::text              as count,
            avg(value)::text             as avg,
            sum(value)::text             as sum,
            min(value)::text             as min,
            max(value)::text             as max
       from metric_value
      where user_id = $1
        and metric_key = $2
        and ($3::timestamptz is null or occurred_at >= $3)
        and ($4::timestamptz is null or occurred_at <  $4)`,
    [args.userId, args.metricKey, args.from ?? null, args.to ?? null],
  );
  const r = rows[0];
  const num = (v: string | null) => (v === null ? null : Number(v));
  return {
    count: Number(r?.count ?? 0),
    avg: num(r?.avg ?? null),
    sum: num(r?.sum ?? null),
    min: num(r?.min ?? null),
    max: num(r?.max ?? null),
  };
}

/** 某域在时间范围内各指标的键 —— 用于跨域相关性分析 */
export async function metricKeysForDomain(
  db: DbClient,
  args: { userId: string; metricKeys: string[] },
): Promise<string[]> {
  if (args.metricKeys.length === 0) return [];
  const rows = await db.query<{ metric_key: string }>(
    `select distinct metric_key
       from metric_value
      where user_id = $1 and metric_key = any($2::text[])`,
    [args.userId, args.metricKeys],
  );
  return rows.map((r) => r.metric_key);
}
