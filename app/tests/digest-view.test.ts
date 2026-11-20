import { describe, expect, it } from 'vitest';

import { pickDaily, shouldAutoRefresh, startOfDay } from '@/lib/local/digest-view';
import { explainModelError } from '@/lib/local/ai';

const NOW = new Date(2026, 10, 20, 9, 0); // 2026-11-20 09:00 本地时间

function item(id: string, feedId: string, hoursAgo: number) {
  return {
    id,
    feed_id: feedId,
    first_seen_at: new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString(),
  };
}

const interestOf = (feedId: string) => (feedId.startsWith('rust') ? 'rust' : 'product');

describe('pickDaily：今天看哪些', () => {
  it('只要今天新增的', () => {
    const items = [item('a', 'rust-1', 1), item('b', 'rust-1', 30)];
    const { items: picked } = pickDaily(items, interestOf, 10, NOW);
    expect(picked.map((i) => i.id)).toEqual(['a']);
  });

  it('按领域轮转 —— 高产领域不会把低频领域挤掉', () => {
    const items = [
      item('r1', 'rust-1', 1),
      item('r2', 'rust-1', 2),
      item('r3', 'rust-1', 3),
      item('p1', 'product-1', 4),
    ];
    const { items: picked } = pickDaily(items, interestOf, 4, NOW);
    // 第一轮两个领域各取一条，第二轮才开始补 rust
    expect(picked.map((i) => i.id)).toEqual(['r1', 'p1', 'r2', 'r3']);
  });

  it('不超过 limit', () => {
    const items = Array.from({ length: 20 }, (_, i) => item(`x${i}`, 'rust-1', i));
    expect(pickDaily(items, interestOf, 5, NOW).items).toHaveLength(5);
  });

  it('今天没有新内容时退回最近的，并标记 fallback', () => {
    const items = [item('old', 'rust-1', 48)];
    const r = pickDaily(items, interestOf, 10, NOW);
    expect(r.fallback).toBe(true);
    expect(r.items.map((i) => i.id)).toEqual(['old']);
  });

  it('领域内部按时间倒序', () => {
    const items = [item('b', 'rust-1', 5), item('a', 'rust-1', 1)];
    expect(pickDaily(items, interestOf, 10, NOW).items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('limit 为 0 时不返回内容', () => {
    expect(pickDaily([item('a', 'rust-1', 1)], interestOf, 0, NOW).items).toEqual([]);
  });

  it('startOfDay 取本地零点', () => {
    expect(new Date(startOfDay(NOW)).getHours()).toBe(0);
  });
});

describe('shouldAutoRefresh：什么时候拉', () => {
  it('设为「打开时」且今天没抓过 → 拉', () => {
    expect(shouldAutoRefresh(null, null, NOW)).toBe(true);
    expect(shouldAutoRefresh(null, NOW.getTime() - 30 * 3600_000, NOW)).toBe(true);
  });

  it('设为「打开时」且今天抓过 → 不拉', () => {
    expect(shouldAutoRefresh(null, NOW.getTime() - 3600_000, NOW)).toBe(false);
  });

  it('设了 8 点，现在 9 点，今天只在 7 点抓过 → 拉', () => {
    const at7 = new Date(2026, 10, 20, 7, 0).getTime();
    expect(shouldAutoRefresh(8, at7, NOW)).toBe(true);
  });

  it('设了 8 点，现在 9 点，今天 8 点半抓过 → 不拉', () => {
    const at830 = new Date(2026, 10, 20, 8, 30).getTime();
    expect(shouldAutoRefresh(8, at830, NOW)).toBe(false);
  });

  it('设了 12 点，现在 9 点 → 还没到点，不拉', () => {
    expect(shouldAutoRefresh(12, null, NOW)).toBe(false);
  });
});

// ── 模型不可用的提示 ────────────────────────────────────────────────

describe('explainModelError', () => {
  it('模型不存在时补上「现在用哪个、去哪换」', () => {
    const raw =
      'The model or endpoint deepseek-v4-pro-260425 does not exist or you do not have access to it.';
    const out = explainModelError(raw, 'deepseek-v4-pro-260425');
    expect(out).toContain('deepseek-v4-pro-260425');
    expect(out).toContain('从上游获取');
    expect(out).toContain('ep-');
    expect(out).toContain('服务商原话');
  });

  it('无关错误原样返回', () => {
    expect(explainModelError('请求超时', 'm')).toBe('请求超时');
    expect(explainModelError('余额不足', 'm')).toBe('余额不足');
  });

  it('没有模型名时不加工', () => {
    const raw = 'The model does not exist';
    expect(explainModelError(raw, null)).toBe(raw);
  });
});
