/**
 * 第二档的三项：
 *   ① 校验失败后的一次修复重试
 *   ② 低置信度标记（needsReview）
 *   ③ 主体名归一（书名/技能名/地名/人名）
 */

import { describe, expect, it } from 'vitest';

import { parseNarration } from '@/lib/llm/parse';
import { isSubjectField, normalizeSubjectName } from '@/lib/llm/normalize-values';
import { needsReviewOf } from '@/lib/capture/pipeline';
import type { LLMProvider, StructuredResult } from '@/lib/providers/types';
import type { ParseEnvelope } from '@/lib/llm/schemas/envelope';

/* ── 假 provider：按顺序返回预设结果 ─────────────────────────── */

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

const envelope = (records: unknown[]): ParseEnvelope =>
  ({ intent: 'record', domain: 'finance', confidence: 1, records, clarifications: [], followUps: [] }) as ParseEnvelope;

/** 缺 type / amount 的财务记录会被 schema 拒掉 */
const BAD = { domain: 'finance', kind: 'expense', occurredAt: '2026-11-21T10:00:00+08:00', fields: {}, confidence: 0.9 };
const GOOD = { ...BAD, fields: { type: 'expense', amount: 28 } };

describe('修复重试', () => {
  it('第一次有条目被拒 → 再问一次，第二次更好就采用', async () => {
    const { provider, calls } = fakeProvider([envelope([BAD]), envelope([GOOD])]);
    const out = await parseNarration({ provider, model: 'm', text: '买咖啡花了 28 块' });

    expect(calls()).toBe(2);
    expect(out.attempts).toBe(2);
    expect(out.rejected).toHaveLength(0);
    expect(out.envelope?.records).toHaveLength(1);
  });

  it('第二次没有更好 → 保留第一次的结果，不白花那一次', async () => {
    const { provider, calls } = fakeProvider([envelope([BAD]), envelope([BAD])]);
    const out = await parseNarration({ provider, model: 'm', text: '买咖啡花了 28 块' });

    expect(calls()).toBe(2);
    expect(out.attempts).toBe(1);
    expect(out.rejected).toHaveLength(1);
  });

  it('没有条目被拒 → 根本不重试', async () => {
    const { provider, calls } = fakeProvider([envelope([GOOD])]);
    const out = await parseNarration({ provider, model: 'm', text: '买咖啡花了 28 块' });

    expect(calls()).toBe(1);
    expect(out.attempts).toBe(1);
    expect(out.rejected).toHaveLength(0);
  });

  it('整段解析失败不重试 —— 那种情况重问多半还是错', async () => {
    const { provider, calls } = fakeProvider([null, envelope([GOOD])]);
    const out = await parseNarration({ provider, model: 'm', text: '…' });

    expect(calls()).toBe(1);
    expect(out.ok).toBe(false);
  });

  it('第二次多解析出一条有效记录也算更好', async () => {
    const { provider } = fakeProvider([
      envelope([BAD]),
      envelope([GOOD, { ...GOOD, kind: 'income', fields: { type: 'income', amount: 100 } }]),
    ]);
    const out = await parseNarration({ provider, model: 'm', text: '…' });
    expect(out.envelope?.records).toHaveLength(2);
  });
});

describe('低置信度标记', () => {
  it('低于 0.6 要人看一眼', () => {
    expect(needsReviewOf({ confidence: 0.59 })).toBe(true);
    expect(needsReviewOf({ confidence: 0.6 })).toBe(false);
  });

  it('模型显式标了也尊重', () => {
    expect(needsReviewOf({ confidence: 0.95, needsReview: true })).toBe(true);
  });
});

describe('主体名归一', () => {
  it('去书名号与引号', () => {
    expect(normalizeSubjectName('《原则》')).toBe('原则');
    expect(normalizeSubjectName('「Rust」')).toBe('Rust');
  });

  it('全角转半角', () => {
    expect(normalizeSubjectName('Ｒｕｓｔ')).toBe('Rust');
  });

  it('折叠空白', () => {
    expect(normalizeSubjectName('  深度   工作 ')).toBe('深度 工作');
  });

  it('不剥占位符的方括号 —— 剥了还原就对不上', () => {
    expect(normalizeSubjectName('[PII_QUOTED_1]')).toBe('[PII_QUOTED_1]');
  });

  it('不合并同义词 —— 那是人的判断', () => {
    expect(normalizeSubjectName('Rust 语言')).toBe('Rust 语言');
  });

  it('只对主体字段生效', () => {
    expect(isSubjectField('title')).toBe(true);
    expect(isSubjectField('name')).toBe(true);
    expect(isSubjectField('note')).toBe(false);
    expect(isSubjectField('durationMin')).toBe(false);
  });

  it('落库前真的用上了', async () => {
    const { provider } = fakeProvider([
      envelope([
        {
          domain: 'reading',
          kind: 'book_read',
          occurredAt: '2026-11-21T10:00:00+08:00',
          fields: { title: '《原则》' },
          confidence: 0.9,
        },
      ]),
    ]);
    const out = await parseNarration({ provider, model: 'm', text: '读完《原则》' });
    expect(out.envelope?.records[0].fields).toMatchObject({ title: '原则' });
  });
});
