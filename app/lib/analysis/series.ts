/**
 * 从记录里构造时间序列 —— 对比台和相关性分析都用它。
 */

import type { SeriesPoint } from './correlation';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;

/** 按天聚合成序列（求和） */
export function dailySum(
  records: RecordRow[],
  pick: (r: RecordRow) => number | null,
): SeriesPoint[] {
  const sums = new Map<number, number>();
  for (const r of records) {
    const v = pick(r);
    if (v === null || !Number.isFinite(v)) continue;
    const t = new Date(r.occurred_at as unknown as string).getTime();
    const day = Math.floor(t / DAY) * DAY;
    sums.set(day, (sums.get(day) ?? 0) + v);
  }
  return [...sums.entries()]
    .map(([t, v]) => ({ t, v }))
    .sort((a, b) => a.t - b.t);
}

/** 按天聚合成序列（求均值） */
export function dailyAvg(
  records: RecordRow[],
  pick: (r: RecordRow) => number | null,
): SeriesPoint[] {
  const acc = new Map<number, { sum: number; n: number }>();
  for (const r of records) {
    const v = pick(r);
    if (v === null || !Number.isFinite(v)) continue;
    const t = new Date(r.occurred_at as unknown as string).getTime();
    const day = Math.floor(t / DAY) * DAY;
    const cur = acc.get(day) ?? { sum: 0, n: 0 };
    cur.sum += v;
    cur.n += 1;
    acc.set(day, cur);
  }
  return [...acc.entries()]
    .map(([t, { sum, n }]) => ({ t, v: sum / n }))
    .sort((a, b) => a.t - b.t);
}

/** 按月聚合成序列（求和） */
export function monthlySum(
  records: RecordRow[],
  pick: (r: RecordRow) => number | null,
): SeriesPoint[] {
  const sums = new Map<number, number>();
  for (const r of records) {
    const v = pick(r);
    if (v === null || !Number.isFinite(v)) continue;
    const d = new Date(r.occurred_at as unknown as string);
    const t = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    sums.set(t, (sums.get(t) ?? 0) + v);
  }
  return [...sums.entries()]
    .map(([t, v]) => ({ t, v }))
    .sort((a, b) => a.t - b.t);
}

/** 序列的统计摘要，给 UI 显示 */
export function summarize(series: SeriesPoint[]): {
  avg: number | null;
  total: number;
  min: number | null;
  max: number | null;
  count: number;
} {
  if (series.length === 0) {
    return { avg: null, total: 0, min: null, max: null, count: 0 };
  }
  const vs = series.map((s) => s.v);
  return {
    avg: vs.reduce((a, b) => a + b, 0) / vs.length,
    total: vs.reduce((a, b) => a + b, 0),
    min: Math.min(...vs),
    max: Math.max(...vs),
    count: vs.length,
  };
}
