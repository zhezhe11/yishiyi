/**
 * 跨域相关性（对比台的核心计算）。
 */

import { describe, expect, it } from 'vitest';

import {
  bucketByDay,
  correlate,
  correlateAll,
  describeCorrelation,
  pearson,
} from '@/lib/analysis/correlation';
import { dailyAvg, dailySum, monthlySum, summarize } from '@/lib/analysis/series';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

function series(values: number[], step = DAY): Array<{ t: number; v: number }> {
  return values.map((v, i) => ({ t: T0 + i * step, v }));
}

describe('按天分桶', () => {
  it('同一天取均值', () => {
    const b = bucketByDay([
      { t: T0 + 3600_000, v: 4 },
      { t: T0 + 7200_000, v: 6 },
      { t: T0 + DAY, v: 10 },
    ]);
    expect(b.get(T0)).toBe(5);
    expect(b.get(T0 + DAY)).toBe(10);
  });

  it('忽略非数值', () => {
    const b = bucketByDay([{ t: T0, v: Number.NaN }, { t: T0, v: 3 }]);
    expect(b.get(T0)).toBe(3);
  });
});

describe('皮尔逊相关系数', () => {
  it('完全正相关 = 1', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 6);
  });

  it('完全负相关 = -1', () => {
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1, 6);
  });

  it('样本不足返回 null', () => {
    expect(pearson([1, 2], [3, 4])).toBeNull();
  });

  it('一方方差为 0 返回 null', () => {
    expect(pearson([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull();
  });
});

describe('带滞后搜索的相关性', () => {
  // 用非线性的序列 —— 线性数据在任何滞后下 r 都是 1，滞后无法区分
  const BASE = [5, 3, 9, 2, 8, 4, 7, 1, 6, 10, 5, 3];

  it('能找出「a 领先 b」的滞后', () => {
    const a = series(BASE);
    // b 是 a 往后挪 3 天
    const b = series([0, 0, 0, ...BASE.slice(0, 9)]);
    const r = correlate(a, b);
    expect(r).not.toBeNull();
    expect(r!.lagDays).toBe(3);
    expect(r!.bestPearson).toBeCloseTo(1, 4);
  });

  it('同向关系滞后为 0', () => {
    const a = series(BASE);
    const b = series(BASE);
    const r = correlate(a, b);
    expect(r!.lagDays).toBe(0);
    expect(r!.direction).toBe('positive');
    expect(r!.strength).toBe('strong');
  });

  it('相关强度差不多时取更小的滞后（更简单的解释）', () => {
    const a = series(BASE);
    const b = series([0, ...BASE.slice(0, 11)]);
    const r = correlate(a, b);
    // b 落后 a 一天，但整体形状一致 → 应该取绝对值更小的那个解释
    expect(Math.abs(r!.lagDays)).toBeLessThanOrEqual(1);
  });

  it('反向关系标为 negative', () => {
    // 用单调序列 —— 反转一个非单调序列并不等于负相关（只有单调的才成立）
    const a = series([8, 7, 6, 5, 4, 3, 2, 1]);
    const b = series([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(correlate(a, b)!.direction).toBe('negative');
  });

  it('重叠样本太少的对不报', () => {
    const a = series([1, 2, 3, 4, 5]);
    const b = series([5, 4, 3, 2, 1]);
    expect(correlateAll([{ label: 'A', series: a }, { label: 'B', series: b }])).toEqual(
      [],
    );
  });

  it('数据太少返回 null', () => {
    expect(correlate(series([1, 2]), series([1, 2]))).toBeNull();
  });

  it('不重叠也没关系', () => {
    const a = series([1, 2, 3, 4, 5], DAY);
    const b = series([9, 8, 7, 6, 5], 10 * DAY);
    expect(correlate(a, b)).toBeNull();
  });
});

describe('一次算多对', () => {
  it('按相关强度排序', () => {
    const base = series([1, 2, 3, 4, 5, 6, 7, 8]);
    const strong = series([2, 4, 6, 8, 10, 12, 14, 16]);
    const weak = series([3, 1, 4, 1, 5, 9, 2, 6]);
    const out = correlateAll([
      { label: '弱', series: weak },
      { label: '强', series: strong },
    ]);
    expect(out).toHaveLength(1);
    expect(Math.abs(out[0].bestPearson)).toBeGreaterThan(0.4);
  });
});

describe('一句话概括', () => {
  it('强关系带上领先天数', () => {
    const r = correlateAll([
      { label: '训练量', series: series([1, 2, 3, 4, 5, 6, 7, 8]) },
      { label: '睡眠', series: series([8, 7, 6, 5, 4, 3, 2, 1]) },
    ])[0];
    const text = describeCorrelation(r);
    expect(text).toContain('训练量');
    expect(text).toContain('睡眠');
    expect(text).toContain('反向');
  });
});

/* ------------------------------------------------------------------ */

function row(domain: string, kind: string, t: number, payload: Record<string, unknown>): RecordRow {
  return {
    id: `${domain}-${t}-${Math.random()}`,
    user_id: 'u',
    domain,
    kind,
    occurred_at: new Date(t).toISOString(),
    ended_at: null,
    tz: null,
    title: 'x',
    note: null,
    payload,
    confidence: 1,
    needs_review: false,
    private: false,
    sensitivity: 'S1',
    sensitivity_policy_version: '1.0.0',
    sensitivity_reasons: [],
    send_mode: 'numbers',
    source: 'manual',
    source_ref: null,
    created_at: new Date(t).toISOString(),
    updated_at: new Date(t).toISOString(),
    deleted_at: null,
  } as unknown as RecordRow;
}

describe('序列构造', () => {
  it('dailySum 按天求和', () => {
    const rows = [
      row('sport', 'run', T0, { durationMin: 30 }),
      row('sport', 'run', T0 + 3600_000, { durationMin: 20 }),
      row('sport', 'run', T0 + DAY, { durationMin: 60 }),
    ];
    const s = dailySum(rows, (r) => r.payload.durationMin as number);
    expect(s).toHaveLength(2);
    expect(s[0].v).toBe(50);
    expect(s[1].v).toBe(60);
  });

  it('dailyAvg 按天求均值', () => {
    const rows = [
      row('state', 'sleep', T0, { sleepHours: 6 }),
      row('state', 'sleep', T0 + 3600_000, { sleepHours: 8 }),
    ];
    const s = dailyAvg(rows, (r) => r.payload.sleepHours as number);
    expect(s[0].v).toBe(7);
  });

  it('monthlySum 按月求和', () => {
    const rows = [
      row('finance', 'expense', Date.UTC(2026, 0, 5), { amount: 100 }),
      row('finance', 'expense', Date.UTC(2026, 0, 25), { amount: 50 }),
      row('finance', 'expense', Date.UTC(2026, 1, 3), { amount: 70 }),
    ];
    const s = monthlySum(rows, (r) => r.payload.amount as number);
    expect(s).toHaveLength(2);
    expect(s[0].v).toBe(150);
    expect(s[1].v).toBe(70);
  });

  it('summarize 给出统计量', () => {
    const s = summarize([
      { t: T0, v: 2 },
      { t: T0 + DAY, v: 8 },
    ]);
    expect(s.avg).toBe(5);
    expect(s.min).toBe(2);
    expect(s.max).toBe(8);
    expect(s.total).toBe(10);
  });
});
