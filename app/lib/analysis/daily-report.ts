/**
 * 日报 —— 一天的切片。
 *
 * **数字全部由程序算**（§D6）：日报里出现的每个数都能在原始记录里找到出处，
 * 不交给模型编。模型可以写解读，但数据必须是算出来的。
 *
 * 一天包含三块：
 *   ① 那天记了什么（逐条，按时间排）
 *   ② 那天的关键状态（情绪/压力/精力/睡眠、体重、训练量）
 *   ③ 与上周同一天比 —— 有对比的日报才有信息量，光是罗列没有
 */

import { num, occurredAt, payloadOf, startOfDay, str } from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;

export interface DailyEntry {
  id: string;
  at: Date;
  domain: string;
  kind: string;
  title: string;
  note: string | null;
}

export interface DailyMetrics {
  /** 状态：当天各指标的平均值（一天可能记了好几次） */
  state: {
    mood: number | null;
    stress: number | null;
    energy: number | null;
    sleepHours: number | null;
    samples: number;
  } | null;
  /** 身体：体重是快照而不是累加，取当天最后一次 */
  body: { weightKg: number | null } | null;
  /** 运动：当天累加 */
  sport: { count: number; durationMin: number; distanceKm: number } | null;
  /** 习惯打卡次数 */
  habit: { count: number } | null;
}

export interface DailyReport extends DailyMetrics {
  date: Date;
  /** 距今天多少天，0 = 今天 */
  daysAgo: number;
  entries: DailyEntry[];
  /** 上周同一天 */
  vsLastWeek: {
    entries: number;
    durationMin: number;
    sleepHours: number | null;
  } | null;
  /** 一句话总述 */
  headline: string;
}

export function buildDailyReport(records: RecordRow[], date: Date): DailyReport {
  const dayStart = startOfDay(date).getTime();
  const dayEnd = dayStart + DAY;

  const inDay = records.filter((r) => {
    const t = occurredAt(r).getTime();
    return t >= dayStart && t < dayEnd;
  });

  const entries: DailyEntry[] = inDay
    .map((r) => ({
      id: r.id,
      at: occurredAt(r),
      domain: r.domain,
      kind: r.kind,
      title: r.title ?? str(payloadOf(r), 'stageTitle') ?? '未命名',
      note: r.note ?? str(payloadOf(r), 'note') ?? null,
    }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const metrics = metricsOf(records, dayStart, dayEnd);

  // 上周同一天
  const lastWeek = metricsOf(records, dayStart - 7 * DAY, dayEnd - 7 * DAY);
  const hasLastWeek = lastWeek.entryCount > 0;
  const vsLastWeek = {
    entries: lastWeek.entryCount,
    durationMin: lastWeek.sport?.durationMin ?? 0,
    sleepHours: lastWeek.state?.sleepHours ?? null,
  };

  const today = startOfDay(new Date()).getTime();
  const daysAgo = Math.round((today - dayStart) / DAY);

  return {
    date: new Date(dayStart),
    daysAgo,
    entries,
    ...metrics,
    vsLastWeek: hasLastWeek ? vsLastWeek : null,
    headline: headline(entries, metrics, hasLastWeek ? vsLastWeek : null, daysAgo),
  };
}

/* ------------------------------------------------------------------ */

/** 一天里的关键数字 */
function metricsOf(
  records: RecordRow[],
  from: number,
  to: number,
): DailyMetrics & { entryCount: number } {
  const inRange = records.filter((r) => {
    const t = occurredAt(r).getTime();
    return t >= from && t < to;
  });

  const stateRows = inRange.filter((r) => r.domain === 'state');
  const bodyRows = inRange.filter((r) => r.domain === 'body');
  const sportRows = inRange.filter((r) => r.domain === 'sport');
  const habitRows = inRange.filter((r) => r.domain === 'goal');

  const state = stateRows.length
    ? {
        mood: avg(stateRows, 'mood'),
        stress: avg(stateRows, 'stress'),
        energy: avg(stateRows, 'energy'),
        sleepHours: avg(stateRows, 'sleepHours'),
        samples: stateRows.length,
      }
    : null;

  // 体重是快照 —— 当天最后一次算数
  const lastWeight = lastValue(bodyRows, 'weightKg');

  const sport = sportRows.length
    ? {
        count: sportRows.length,
        durationMin: sum(sportRows, 'durationMin'),
        distanceKm: round(sum(sportRows, 'distanceKm')),
      }
    : null;

  const habit = habitRows.length ? { count: habitRows.length } : null;

  return {
    state,
    body: bodyRows.length ? { weightKg: lastWeight } : null,
    sport,
    habit,
    entryCount: inRange.length,
  };
}

/** 往回能翻多少天 —— 再往前就没有记录了，翻了也没话说 */
export function daysBackAvailable(records: RecordRow[]): number {
  if (records.length === 0) return 0;
  let min = Infinity;
  for (const r of records) {
    const t = occurredAt(r).getTime();
    if (t < min) min = t;
  }
  return Math.max(0, Math.floor((Date.now() - min) / DAY));
}

/* ------------------------------------------------------------------ */

function avg(rows: RecordRow[], path: string): number | null {
  const vals = rows
    .map((r) => num(payloadOf(r), path))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length === 0) return null;
  return round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function sum(rows: RecordRow[], path: string): number {
  return rows.reduce((a, r) => {
    const v = num(payloadOf(r), path);
    return a + (v ?? 0);
  }, 0);
}

function lastValue(rows: RecordRow[], path: string): number | null {
  const sorted = [...rows].sort(
    (a, b) => occurredAt(a).getTime() - occurredAt(b).getTime(),
  );
  for (let i = sorted.length - 1; i >= 0; i--) {
    const v = num(payloadOf(sorted[i]), path);
    if (v !== null) return v;
  }
  return null;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 一句话总述 —— 全是规则拼出来的，不含糊 */
function headline(
  entries: DailyEntry[],
  m: DailyMetrics,
  lastWeek: { entries: number; durationMin: number; sleepHours: number | null } | null,
  daysAgo: number,
): string {
  const when = daysAgo === 0 ? '今天' : daysAgo === 1 ? '昨天' : `${daysAgo} 天前`;

  if (entries.length === 0) {
    return `${when}还没有记录。记一条，这一天就有话说了。`;
  }

  const parts: string[] = [`记了 ${entries.length} 条`];

  if (m.sport && m.sport.durationMin > 0) {
    parts.push(
      `训练 ${Math.round(m.sport.durationMin)} 分钟` +
        (m.sport.distanceKm > 0 ? ` / ${m.sport.distanceKm} 公里` : ''),
    );
  }
  if (m.state?.sleepHours) {
    parts.push(`睡了 ${m.state.sleepHours} 小时`);
  }
  if (m.state?.mood !== null && m.state?.mood !== undefined) {
    parts.push(`情绪 ${m.state.mood}`);
  }
  if (m.body?.weightKg) {
    parts.push(`体重 ${m.body.weightKg}kg`);
  }

  let text = `${when}${parts.join('，')}。`;

  if (lastWeek) {
    const dEntries = entries.length - lastWeek.entries;
    const dMin = (m.sport?.durationMin ?? 0) - lastWeek.durationMin;
    const bits: string[] = [];
    if (dEntries !== 0) bits.push(`多记 ${Math.abs(dEntries)} 条`);
    if (Math.abs(dMin) >= 5) bits.push(`训练${dMin > 0 ? '多' : '少'} ${Math.abs(Math.round(dMin))} 分钟`);
    if (bits.length > 0) text += `比上周同一天${bits.join('、')}。`;
  }

  return text;
}
