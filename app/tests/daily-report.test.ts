/**
 * 日报。
 *
 * 锁住几件容易算错的事：状态取平均而不是最后一次、体重取快照而不是累加、
 * 训练量要累加、对比的是上周同一天而不是昨天。
 */

import { describe, expect, it } from 'vitest';

import { buildDailyReport, daysBackAvailable } from '@/lib/analysis/daily-report';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;

function row(
  domain: string,
  kind: string,
  at: string,
  title: string,
  payload: Record<string, unknown> = {},
  note: string | null = null,
): RecordRow {
  return {
    id: `${domain}-${at}-${title}`,
    user_id: 'u',
    domain,
    kind,
    occurred_at: at,
    ended_at: null,
    tz: null,
    title,
    note,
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
    created_at: at,
    updated_at: at,
    deleted_at: null,
  } as unknown as RecordRow;
}

/** 本地时间 —— 日报是按「本地的一天」算的，测试数据不能用 UTC */
const at = (month: number, day: number, hour = 12, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute, 0).toISOString();

/** 被测的那一天：2026 年 11 月 5 日 */
const THAT_DAY = new Date(2026, 10, 5, 23, 0, 0);

describe('日报', () => {
  it('没有记录的那天，说清楚是空的', () => {
    const r = buildDailyReport([], THAT_DAY);
    expect(r.entries).toHaveLength(0);
    expect(r.headline).toContain('还没有记录');
    expect(r.state).toBeNull();
    expect(r.sport).toBeNull();
  });

  it('只统计那一天 —— 前后的记录都不算', () => {
    const records = [
      row('sport', 'run', at(11, 4, 8), '前天跑的'),
      row('sport', 'run', at(11, 5, 8), '今天跑的'),
      row('sport', 'run', at(11, 6, 8), '明天跑的'),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].title).toBe('今天跑的');
  });

  it('条目按时间排', () => {
    const records = [
      row('reading', 'book_read', at(11, 5, 21), '晚上读的'),
      row('sport', 'run', at(11, 5, 7), '早上跑的'),
      row('state', 'mood', at(11, 5, 12), '中午的状态'),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.entries.map((e) => e.title)).toEqual(['早上跑的', '中午的状态', '晚上读的']);
  });

  it('状态取当天平均，不取最后一次', () => {
    const records = [
      row('state', 'mood', at(11, 5, 8), '早', { mood: 2, sleepHours: 7 }),
      row('state', 'mood', at(11, 5, 20), '晚', { mood: 4, sleepHours: 7 }),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.state?.mood).toBe(3);
    expect(r.state?.samples).toBe(2);
  });

  it('体重取当天最后一次，不累加', () => {
    const records = [
      row('body', 'weight', at(11, 5, 7, 30), '早称', { weightKg: 71 }),
      row('body', 'weight', at(11, 5, 21), '晚称', { weightKg: 70.6 }),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.body?.weightKg).toBe(70.6);
  });

  it('训练量当天累加', () => {
    const records = [
      row('sport', 'run', at(11, 5, 7), '跑', { durationMin: 30, distanceKm: 5 }),
      row('sport', 'lift', at(11, 5, 19), '举', { durationMin: 45, distanceKm: 0 }),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.sport?.durationMin).toBe(75);
    expect(r.sport?.distanceKm).toBe(5);
    expect(r.sport?.count).toBe(2);
  });

  it('对比的是上周同一天，不是昨天', () => {
    const records = [
      row('sport', 'run', at(11, 5, 7), '今天', { durationMin: 40 }),
      row('sport', 'run', at(10, 29, 7), '上周同一天', { durationMin: 20 }),
      row('sport', 'run', at(11, 4, 7), '昨天', { durationMin: 999 }),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.vsLastWeek?.durationMin).toBe(20);
    expect(r.vsLastWeek?.entries).toBe(1);
  });

  it('上周同一天没记录时不做对比', () => {
    const records = [row('sport', 'run', at(11, 5, 7), '今天', { durationMin: 40 })];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.vsLastWeek).toBeNull();
  });

  it('一句话里有条数、训练量与睡眠', () => {
    const records = [
      row('sport', 'run', at(11, 5, 7), '跑', { durationMin: 40, distanceKm: 5 }),
      row('state', 'mood', at(11, 5, 8), '状态', { mood: 4, sleepHours: 7.5 }),
    ];
    const r = buildDailyReport(records, THAT_DAY);
    expect(r.headline).toContain('记了 2 条');
    expect(r.headline).toContain('训练 40 分钟');
    expect(r.headline).toContain('睡了 7.5 小时');
    expect(r.headline).toContain('情绪 4');
  });

  it('相对天数为 0 表示今天', () => {
    const r = buildDailyReport([], new Date());
    expect(r.daysAgo).toBe(0);
  });
});

describe('能往回翻多少天', () => {
  it('按最早一条记录算', () => {
    const records = [
      row('sport', 'run', new Date(Date.now() - 3 * DAY).toISOString(), '三天前'),
      row('sport', 'run', new Date().toISOString(), '今天'),
    ];
    expect(daysBackAvailable(records)).toBe(3);
  });

  it('一条记录都没有就是 0', () => {
    expect(daysBackAvailable([])).toBe(0);
  });
});
