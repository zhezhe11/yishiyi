import { describe, expect, it } from 'vitest';

import { idleDays, splitByAge } from '@/lib/local/todo-age';

const NOW = new Date(2026, 10, 20, 9, 0).getTime();
const days = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const todo = (id: string, createdAt: string) => ({ id, created_at: createdAt });

describe('待办放了多久', () => {
  it('按整天算', () => {
    expect(idleDays(days(0), NOW)).toBe(0);
    expect(idleDays(days(7), NOW)).toBe(7);
    expect(idleDays(days(1.5), NOW)).toBe(1);
  });

  it('未来时间当 0，不出负数', () => {
    expect(idleDays(new Date(NOW + 86_400_000).toISOString(), NOW)).toBe(0);
  });
});

describe('按时间分档', () => {
  it('超过 30 天的进「更早」', () => {
    const list = [todo('a', days(1)), todo('b', days(29)), todo('c', days(31))];
    const { active, stale } = splitByAge(list, NOW, 30);
    expect(active.map((t) => t.id)).toEqual(['a', 'b']);
    expect(stale.map((t) => t.id)).toEqual(['c']);
  });

  it('刚好 30 天还算活跃（边界不减一天）', () => {
    const { active, stale } = splitByAge([todo('x', days(30))], NOW, 30);
    expect(active.map((t) => t.id)).toEqual(['x']);
    expect(stale).toEqual([]);
  });

  it('空列表不炸', () => {
    expect(splitByAge([], NOW, 30)).toEqual({ active: [], stale: [] });
  });
});
