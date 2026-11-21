/**
 * 规划器：结构化输出失败时也要给出可用的兜底查询。
 */

import { describe, expect, it } from 'vitest';

import { planTurn } from '@/lib/agent/plan';
import type { LLMProvider, StructuredResult } from '@/lib/providers/types';

function provider(impl: () => Promise<StructuredResult<unknown>>): LLMProvider {
  return { parseStructured: impl } as unknown as LLMProvider;
}

const ok = (value: unknown): StructuredResult<unknown> => ({
  value,
  level: 'tool',
  raw: '',
  latencyMs: 1,
});

describe('planTurn', () => {
  it('正常返回时清洗查询词', async () => {
    const p = provider(async () =>
      ok({
        mode: 'search',
        queries: ['1. Rust 异步 2026', '  ', 'Rust tokio 最新', 'x'.repeat(80)],
      }),
    );
    const plan = await planTurn({ provider: p, model: 'm', text: 'Rust 异步最近怎么样' });
    expect(plan.mode).toBe('search');
    expect(plan.queries).toEqual(['1. Rust 异步 2026', 'Rust tokio 最新']);
  });

  it('watch 模式保留主题与动作', async () => {
    const p = provider(async () =>
      ok({ mode: 'watch', queries: ['AI 编程工具'], topic: 'AI 编程工具', watchAction: 'add' }),
    );
    const plan = await planTurn({ provider: p, model: 'm', text: '跟踪：AI 编程工具' });
    expect(plan.mode).toBe('watch');
    expect(plan.topic).toBe('AI 编程工具');
    expect(plan.watchAction).toBe('add');
  });

  it('模型没给查询词时用兜底查询', async () => {
    const p = provider(async () => ok({ mode: 'search', queries: [] }));
    const plan = await planTurn({ provider: p, model: 'm', text: '向量数据库最近有什么新进展' });
    expect(plan.queries.length).toBeGreaterThan(0);
    expect(plan.queries[0]).toContain('向量数据库');
  });

  it('结构化调用抛错时仍能继续', async () => {
    const p = provider(async () => {
      throw new Error('不支持');
    });
    const plan = await planTurn({ provider: p, model: 'm', text: '最近的开源模型' });
    expect(plan.mode).toBe('search');
    expect(plan.queries.length).toBeGreaterThan(0);
  });

  it('用户强制研究时模式不被覆盖', async () => {
    const p = provider(async () => ok({ mode: 'search', queries: ['a'] }));
    const plan = await planTurn({
      provider: p,
      model: 'm',
      text: 'Rust 异步',
      forcedMode: 'deep',
    });
    expect(plan.mode).toBe('deep');
  });
});
