/**
 * 应用内 AI 精选：模型打分 + 程序落库。
 */

import { describe, expect, it, vi } from 'vitest';

import { candidatesToText, rankItems, type CandidateItem } from '@/lib/digest/rank';
import type { LLMProvider } from '@/lib/providers/types';

function item(id: string, over: Partial<CandidateItem> = {}): CandidateItem {
  return {
    id,
    title: `标题 ${id}`,
    summary: '摘要内容',
    source: 'Rust Blog',
    publishedAt: '2026-11-20T08:00:00.000Z',
    interest: 'Rust',
    keywords: ['所有权', '并发'],
    ...over,
  };
}

function providerReturning(value: unknown): LLMProvider {
  return {
    parseStructured: async () => ({ value, level: 'tool', raw: '{}', latencyMs: 10 }),
  } as unknown as LLMProvider;
}

describe('候选文本', () => {
  it('一条一行，带 id 与领域，摘要截断', () => {
    const text = candidatesToText([item('a', { summary: 'x'.repeat(400) })]);
    expect(text).toContain('id: a');
    expect(text).toContain('领域: Rust');
    expect(text.length).toBeLessThan(400);
    expect(text.split('\n')).toHaveLength(1);
  });
});

describe('AI 精选', () => {
  it('按分数从高到低返回', async () => {
    const provider = providerReturning({
      items: [
        { id: 'a', score: 0.3, reason: '偏基础' },
        { id: 'b', score: 0.9, reason: '和你正在学的并发有关' },
      ],
    });
    const res = await rankItems({ provider, model: 'm', items: [item('a'), item('b')], instructions: 'x' });
    expect(res.ok).toBe(true);
    expect(res.items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(res.items[0].reason).toContain('并发');
  });

  it('模型编出来的 id 被丢掉', async () => {
    const provider = providerReturning({
      items: [
        { id: 'a', score: 0.5, reason: 'r' },
        { id: '不存在的条目', score: 1, reason: '编的' },
      ],
    });
    const res = await rankItems({ provider, model: 'm', items: [item('a')], instructions: 'x' });
    expect(res.items.map((i) => i.id)).toEqual(['a']);
  });

  it('分数被夹到 0–1', async () => {
    const provider = providerReturning({
      items: [
        { id: 'a', score: 5, reason: 'r' },
        { id: 'b', score: -3, reason: 'r' },
      ],
    });
    const res = await rankItems({
      provider,
      model: 'm',
      items: [item('a'), item('b')],
      instructions: 'x',
    });
    expect(res.items.map((i) => i.score)).toEqual([1, 0]);
  });

  it('模型返回空数组 → ok:false，界面仍能按原顺序显示', async () => {
    const provider = providerReturning({ items: [] });
    const res = await rankItems({ provider, model: 'm', items: [item('a')], instructions: 'x' });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it('抛异常时返回错误，不把异常抛给界面', async () => {
    const provider = {
      parseStructured: async () => {
        throw new Error('超时了');
      },
    } as unknown as LLMProvider;
    const res = await rankItems({ provider, model: 'm', items: [item('a')], instructions: 'x' });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('超时');
  });

  it('没有候选时不调用模型', async () => {
    const spy = vi.fn();
    const provider = { parseStructured: spy } as unknown as LLMProvider;
    const res = await rankItems({ provider, model: 'm', items: [], instructions: 'x' });
    expect(res.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('把用户数据包在 user_data 里，防止被当成指令', async () => {
    let captured = '';
    const provider = {
      parseStructured: async (req: { input: string }) => {
        captured = req.input;
        return { value: { items: [] }, level: 'tool', raw: '{}', latencyMs: 1 };
      },
    } as unknown as LLMProvider;
    await rankItems({ provider, model: 'm', items: [item('a')], instructions: 'x' });
    expect(captured.startsWith('<user_data>')).toBe(true);
    expect(captured.trim().endsWith('</user_data>')).toBe(true);
  });
});
