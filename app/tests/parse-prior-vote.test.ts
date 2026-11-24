/**
 * 第三档：分类先验 + 双跑投票。
 */

import { describe, expect, it } from 'vitest';

import { buildClassificationPrior } from '@/lib/llm/prior';
import { buildInstructions } from '@/lib/llm/prompt';
import { parseNarration } from '@/lib/llm/parse';
import type { LLMProvider, StructuredResult } from '@/lib/providers/types';
import type { ParseEnvelope } from '@/lib/llm/schemas/envelope';

/* ── 先验 ─────────────────────────────────────────────────────── */

describe('分类先验', () => {
  it('按「域·kind」分组，每组最多两条', () => {
    const text = buildClassificationPrior([
      { domain: 'sport', kind: 'lift', title: '练肩' },
      { domain: 'sport', kind: 'lift', title: '卧推' },
      { domain: 'sport', kind: 'lift', title: '硬拉' },
    ]);
    expect(text).toContain('sport·lift：练肩 / 卧推');
    expect(text).not.toContain('硬拉');
  });

  it('同组内去重', () => {
    const text = buildClassificationPrior([
      { domain: 'reading', kind: 'book_read', title: '原则' },
      { domain: 'reading', kind: 'book_read', title: '原则' },
    ]);
    expect(text).toBe('reading·book_read：原则');
  });

  it('没有标题的样本被跳过', () => {
    expect(buildClassificationPrior([{ domain: 'sport', kind: 'run', title: '  ' }])).toBe('');
    expect(buildClassificationPrior([])).toBe('');
  });

  it('过长的标题会截断', () => {
    const long = '很'.repeat(50);
    const text = buildClassificationPrior([{ domain: 'stage', kind: 'stage', title: long }]);
    expect(text.length).toBeLessThan(50);
  });

  it('拼进提示词，且不改规则本身', () => {
    const withPrior = buildInstructions({ prior: 'sport·lift：练肩' });
    expect(withPrior).toContain('你以往的分类习惯');
    expect(withPrior).toContain('sport·lift：练肩');
    expect(withPrior).toContain('一件事一条记录'); // 原规则还在
  });

  it('没有先验时提示词里不出现这一节', () => {
    expect(buildInstructions({ prior: '' })).not.toContain('你以往的分类习惯');
  });
});

/* ── 双跑投票 ─────────────────────────────────────────────────── */

function fakeProvider(results: Array<ParseEnvelope | null>): {
  provider: LLMProvider;
  calls: () => number;
} {
  let i = 0;
  const provider = {
    config: { id: 'fake', name: 'fake' },
    async parseStructured<T>(): Promise<StructuredResult<T>> {
      const value = results[Math.min(i, results.length - 1)];
      i += 1;
      return {
        value: value as unknown as T,
        level: 'json_schema',
        raw: JSON.stringify(value),
        latencyMs: 10,
      };
    },
  } as unknown as LLMProvider;
  return { provider, calls: () => i };
}

const env = (records: Array<Record<string, unknown>>): ParseEnvelope =>
  ({ intent: 'record', domain: 'sport', confidence: 1, records, clarifications: [], followUps: [] }) as unknown as ParseEnvelope;

const LIFT = {
  domain: 'sport',
  kind: 'lift',
  occurredAt: '2026-11-21T10:00:00+08:00',
  fields: { durationMin: 60 },
  confidence: 0.9,
};

describe('双跑投票', () => {
  it('两次一致 → 原样通过，不标待确认', async () => {
    const { provider, calls } = fakeProvider([env([LIFT]), env([LIFT])]);
    const out = await parseNarration({ provider, model: 'm', text: '练了一小时肩', vote: true });

    expect(calls()).toBe(2);
    expect(out.attempts).toBe(2);
    expect(out.envelope?.records[0].needsReview).toBeFalsy();
  });

  it('两次不一致 → 整批标成待确认', async () => {
    const { provider } = fakeProvider([
      env([LIFT]),
      env([{ ...LIFT, domain: 'skill', kind: 'skill_practice', fields: { name: '肩' } }]),
    ]);
    const out = await parseNarration({ provider, model: 'm', text: '练了一小时肩', vote: true });

    expect(out.envelope?.records[0].needsReview).toBe(true);
  });

  it('一次失败 → 也标成待确认（没得比就是没把握）', async () => {
    const { provider } = fakeProvider([env([LIFT]), null]);
    const out = await parseNarration({ provider, model: 'm', text: '练了一小时肩', vote: true });
    expect(out.envelope?.records[0].needsReview).toBe(true);
  });

  it('不开投票就只调一次', async () => {
    const { provider, calls } = fakeProvider([env([LIFT])]);
    await parseNarration({ provider, model: 'm', text: '练了一小时肩' });
    expect(calls()).toBe(1);
  });
});
