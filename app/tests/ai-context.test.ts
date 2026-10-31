/**
 * 给模型的数据上下文。
 *
 * 这里锁住一个踩过的坑：**必须按域采样**。
 * 曾经用「全局最近 N 条」，结果运动/状态天天有，把更早的城市记录全挤出去，
 * 模型于是回答「我只看到泉州」。
 */

import { describe, expect, it } from 'vitest';

import { buildDataContext } from '@/lib/local/ai';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 31);

function row(
  domain: string,
  kind: string,
  daysAgo: number,
  title: string,
  payload: Record<string, unknown> = {},
): RecordRow {
  const t = NOW - daysAgo * DAY;
  return {
    id: `${domain}-${daysAgo}-${title}`,
    user_id: 'u',
    domain,
    kind,
    occurred_at: new Date(t).toISOString(),
    ended_at: null,
    tz: null,
    title,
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

describe('按域采样', () => {
  it('近期记录再多，也不会挤掉更早的其他域', () => {
    const records: RecordRow[] = [];
    // 100 条最近的运动记录
    for (let i = 0; i < 100; i++) {
      records.push(row('sport', 'run', i, `跑步 ${i}`, { sport: 'run', distanceKm: 5 }));
    }
    // 3 条 200 天前的城市记录
    records.push(row('geo', 'visit', 200, '泉州', { place: '泉州', days: 3 }));
    records.push(row('geo', 'visit', 210, '成都', { place: '成都', days: 5 }));
    records.push(row('geo', 'visit', 220, '厦门', { place: '厦门', days: 2 }));

    const ctx = buildDataContext(records);

    expect(ctx).toContain('泉州');
    expect(ctx).toContain('成都');
    expect(ctx).toContain('厦门');
    expect(ctx).toContain('【城市】');
  });

  it('每个域最多取十几条，不会把上下文撑爆', () => {
    const records: RecordRow[] = [];
    for (let i = 0; i < 200; i++) {
      records.push(row('sport', 'run', i, `跑步 ${i}`, { sport: 'run' }));
    }
    const ctx = buildDataContext(records, { perDomain: 5 });
    const lines = ctx.split('\n').filter((l) => l.startsWith('- '));
    expect(lines.length).toBe(5);
    // 要告诉模型"还有更多"
    expect(ctx).toContain('以下是最近 5 条');
  });

  it('带出地名等标识字段，而不是只有数字', () => {
    const ctx = buildDataContext([row('geo', 'visit', 10, '青岛', { place: '青岛', days: 3 })]);
    expect(ctx).toContain('青岛');
    expect(ctx).toContain('天数 3');
  });

  it('空库给出明确提示', () => {
    expect(buildDataContext([])).toBe('（还没有任何记录）');
  });

  it('按域分组，顺序稳定（记录多的域在前）', () => {
    const records = [
      row('sport', 'run', 1, '跑步', { sport: 'run' }),
      row('sport', 'run', 2, '跑步', { sport: 'run' }),
      row('geo', 'visit', 3, '泉州', { place: '泉州' }),
    ];
    const ctx = buildDataContext(records);
    expect(ctx.indexOf('【健身】')).toBeLessThan(ctx.indexOf('【城市】'));
  });
});