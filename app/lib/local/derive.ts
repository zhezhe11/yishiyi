/**
 * 从记录里派生视图需要的数据。
 *
 * 数据量是「个人一生的记录」，几千到几万条，在浏览器里直接计算完全够用。
 * 真到十万条以上再考虑下推到 SQL 聚合。
 */

import type { RecordRow } from '@/lib/db/records';

export function payloadOf(r: RecordRow): Record<string, unknown> {
  return (r.payload ?? {}) as Record<string, unknown>;
}

export function byDomain(records: RecordRow[], domain: string): RecordRow[] {
  return records.filter((r) => r.domain === domain);
}

export function num(p: Record<string, unknown>, key: string): number | null {
  const v = p[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function str(p: Record<string, unknown>, key: string): string | null {
  const v = p[key];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export function occurredAt(r: RecordRow): Date {
  const v = r.occurred_at as unknown;
  return v instanceof Date ? v : new Date(String(v));
}

export function newestFirst(records: RecordRow[]): RecordRow[] {
  return [...records].sort((a, b) => occurredAt(b).getTime() - occurredAt(a).getTime());
}

/* ------------------------------------------------------------------ */
/* 时间格式化                                                           */
/* ------------------------------------------------------------------ */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function relativeTime(d: Date): string {
  const diff = Date.now() - d.getTime();
  if (diff < 5 * MIN) return '刚刚';
  if (diff < HOUR) return `${Math.floor(diff / MIN)} 分钟前`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} 小时前`;

  const today = startOfDay(new Date());
  const that = startOfDay(d);
  const days = Math.round((today.getTime() - that.getTime()) / DAY);
  if (days === 1) return '昨天';
  if (days === 2) return '前天';
  if (days < 7) return `${days} 天前`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function fmtDay(d: Date): string {
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function fmtDateShort(d: Date): string {
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

/** 连续记录天数 —— 从今天（或昨天）往前数 */
export function streakDays(records: RecordRow[]): number {
  const days = new Set(
    records.map((r) => startOfDay(occurredAt(r)).getTime()),
  );
  if (days.size === 0) return 0;

  const today = startOfDay(new Date()).getTime();
  let cursor = days.has(today) ? today : today - DAY;
  if (!days.has(cursor)) return 0;

  let n = 0;
  while (days.has(cursor)) {
    n += 1;
    cursor -= DAY;
  }
  return n;
}

export function countSince(records: RecordRow[], days: number): number {
  const from = Date.now() - days * DAY;
  return records.filter((r) => occurredAt(r).getTime() >= from).length;
}

/** 按天分桶，用于柱状图 */
export function dailyCounts(
  records: RecordRow[],
  days: number,
): Array<{ date: Date; count: number }> {
  const today = startOfDay(new Date());
  const buckets: Array<{ date: Date; count: number }> = [];
  const index = new Map<number, number>();

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * DAY);
    index.set(d.getTime(), buckets.length);
    buckets.push({ date: d, count: 0 });
  }

  for (const r of records) {
    const key = startOfDay(occurredAt(r)).getTime();
    const i = index.get(key);
    if (i !== undefined) buckets[i].count += 1;
  }
  return buckets;
}

/* ------------------------------------------------------------------ */
/* 聚合                                                                 */
/* ------------------------------------------------------------------ */

export function sumBy<T>(items: T[], pick: (t: T) => number | null): number {
  return items.reduce((acc, it) => acc + (pick(it) ?? 0), 0);
}

export function average(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** 简单多项式拟合后的趋势值（用于"本月 vs 上月"这类对比） */
export function inRange(
  records: RecordRow[],
  fromDaysAgo: number,
  toDaysAgo: number,
): RecordRow[] {
  const now = Date.now();
  const from = now - fromDaysAgo * DAY;
  const to = now - toDaysAgo * DAY;
  return records.filter((r) => {
    const t = occurredAt(r).getTime();
    return t >= from && t < to;
  });
}