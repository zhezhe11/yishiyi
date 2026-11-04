/**
 * 时间数轴的计算。
 *
 * 锁住三件容易算错的事：刻度粒度随跨度变、空档取相邻事件之间最长的一段、
 * 单点时轴不能塌成一个点。
 */

import { describe, expect, it } from 'vitest';

import { buildAxis, spanText, type AxisPoint } from '@/lib/analysis/time-axis';

const DAY = 86_400_000;
const OPTS = { width: 1000, pad: 16 };

function pt(id: string, iso: string, track = 'career'): AxisPoint {
  return { id, title: `事件 ${id}`, at: new Date(iso), track };
}

describe('数轴', () => {
  it('没有事件就没有轴', () => {
    expect(buildAxis([], OPTS)).toBeNull();
  });

  it('按时间升序排，并记住两端', () => {
    const m = buildAxis(
      [pt('b', '2026-04-01T00:00:00Z'), pt('a', '2024-01-01T00:00:00Z')],
      OPTS,
    );
    expect(m?.points.map((p) => p.id)).toEqual(['a', 'b']);
    expect(m?.first.id).toBe('a');
    expect(m?.last.id).toBe('b');
  });

  it('单点也画得出 —— 跨度给一天的最小值', () => {
    const m = buildAxis([pt('a', '2026-04-01T00:00:00Z')], OPTS);
    expect(m?.span).toBe(DAY);
    expect(m?.xOf(m.from)).toBe(16);
    expect(m?.xOf(m.to)).toBe(16);
  });

  it('跨度大按年切刻度', () => {
    const m = buildAxis(
      [pt('a', '2023-01-01T00:00:00Z'), pt('b', '2026-01-01T00:00:00Z')],
      OPTS,
    );
    const labels = m!.ticks.map((t) => t.label);
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(labels[0]).toMatch(/^20\d\d$/);
  });

  it('跨度一两年按季度切刻度', () => {
    const m = buildAxis(
      [pt('a', '2025-02-01T00:00:00Z'), pt('b', '2026-02-01T00:00:00Z')],
      OPTS,
    );
    const labels = m!.ticks.map((t) => t.label);
    expect(labels[0]).toMatch(/^20\d\d\.\d\d$/);
    expect(labels.length).toBeGreaterThanOrEqual(4);
  });

  it('跨度几个月按月切刻度', () => {
    const m = buildAxis(
      [pt('a', '2026-01-05T00:00:00Z'), pt('b', '2026-04-05T00:00:00Z')],
      OPTS,
    );
    const labels = m!.ticks.map((t) => t.label);
    expect(labels[0]).toBe('2026.01');
    expect(labels.length).toBeGreaterThanOrEqual(3);
  });

  it('刻度 x 落在轴内', () => {
    const m = buildAxis(
      [pt('a', '2024-01-01T00:00:00Z'), pt('b', '2026-01-01T00:00:00Z')],
      OPTS,
    );
    for (const t of m!.ticks) {
      expect(t.x).toBeGreaterThanOrEqual(OPTS.pad - 1);
      expect(t.x).toBeLessThanOrEqual(OPTS.width - OPTS.pad + 1);
    }
  });

  it('最长空档取相邻事件之间最长的一段', () => {
    const m = buildAxis(
      [
        pt('a', '2026-01-01T00:00:00Z'),
        pt('b', '2026-01-10T00:00:00Z'), // 9 天
        pt('c', '2026-03-01T00:00:00Z'), // 50 天 ← 最长
        pt('d', '2026-03-11T00:00:00Z'), // 10 天
      ],
      OPTS,
    );
    expect(m?.longest.days).toBe(50);
    expect(m?.longest.from).toBe(Date.parse('2026-01-10T00:00:00Z'));
    expect(m?.longest.to).toBe(Date.parse('2026-03-01T00:00:00Z'));
  });

  it('xOf 把时间映射到轴上，两端贴边', () => {
    const m = buildAxis(
      [pt('a', '2026-01-01T00:00:00Z'), pt('b', '2026-01-11T00:00:00Z')],
      OPTS,
    );
    expect(m!.xOf(m!.from)).toBeCloseTo(OPTS.pad, 5);
    expect(m!.xOf(m!.to)).toBeCloseTo(OPTS.width - OPTS.pad, 5);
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
    const t = spanText(1000 * DAY);
    expect(t).toMatch(/^2 年 \d+ 个月$/);
  });
});
