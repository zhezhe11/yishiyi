/**
 * 时间轴的计算。
 *
 * 锁住两件容易算错的事：刻度粒度随跨度变、跨度写成人话。
 */

import { describe, expect, it } from 'vitest';

import { buildTicks, spanText } from '@/lib/analysis/time-axis';

const DAY = 86_400_000;

/** 线性映射：把时间摊到 0…1000 上 */
const mapper = (from: number, to: number) => {
  const span = Math.max(1, to - from);
  return (t: number) => ((t - from) / span) * 1000;
};

describe('刻度', () => {
  it('跨度大按年切', () => {
    const from = Date.parse('2023-01-01T00:00:00Z');
    const to = Date.parse('2026-01-01T00:00:00Z');
    const labels = buildTicks(from, to, mapper(from, to)).map((t) => t.label);
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(labels[0]).toMatch(/^20\d\d$/);
  });

  it('跨度一两年按季度切', () => {
    const from = Date.parse('2025-02-01T00:00:00Z');
    const to = Date.parse('2026-02-01T00:00:00Z');
    const labels = buildTicks(from, to, mapper(from, to)).map((t) => t.label);
    expect(labels[0]).toMatch(/^20\d\d\.\d\d$/);
    expect(labels.length).toBeGreaterThanOrEqual(4);
  });

  it('跨度几个月按月切', () => {
    const from = Date.parse('2026-01-05T00:00:00Z');
    const to = Date.parse('2026-04-05T00:00:00Z');
    const labels = buildTicks(from, to, mapper(from, to)).map((t) => t.label);
    expect(labels[0]).toBe('2026.01');
    expect(labels.length).toBeGreaterThanOrEqual(3);
  });

  it('刻度 x 落在轴内', () => {
    const from = Date.parse('2024-01-01T00:00:00Z');
    const to = Date.parse('2026-01-01T00:00:00Z');
    for (const t of buildTicks(from, to, mapper(from, to))) {
      expect(t.x).toBeGreaterThanOrEqual(-1);
      expect(t.x).toBeLessThanOrEqual(1001);
    }
  });

  it('视野很短时也至少给一个刻度', () => {
    const from = Date.parse('2026-01-01T00:00:00Z');
    const to = Date.parse('2026-01-10T00:00:00Z');
    expect(buildTicks(from, to, mapper(from, to)).length).toBeGreaterThan(0);
  });
});

describe('跨度写法', () => {
  it('不到两个月算天', () => {
    expect(spanText(20 * DAY)).toBe('20 天');
  });

  it('两年以内算月', () => {
    expect(spanText(200 * DAY)).toBe('7 个月');
  });

  it('超过两年算年加月', () => {
    expect(spanText(1000 * DAY)).toMatch(/^2 年 \d+ 个月$/);
  });

  it('整年不带零头', () => {
    expect(spanText(730 * DAY)).toBe('2 年');
  });
});
