/**
 * 解析评测。
 *
 * 默认只跑「打分器自身」的测试（不花钱）。
 * 想跑真实模型：
 *
 *   PARSE_EVAL=1 \
 *   PARSE_EVAL_BASE=https://api.openai.com/v1 \
 *   PARSE_EVAL_KEY=sk-... \
 *   PARSE_EVAL_MODEL=gpt-4o-mini \
 *   npx vitest run tests/parse-eval.test.ts
 *
 * 可选：PARSE_EVAL_PROTOCOL=anthropic|openai（默认 openai）、PARSE_EVAL_MIN=0.8（域准确率下限）
 */

import { describe, expect, it } from 'vitest';

import { formatRunScore, scoreCase, scoreRun, type ParseCase } from '@/lib/llm/eval';
import { PARSE_CASES } from './fixtures/parse-cases';
import type { ParseEnvelope } from '@/lib/llm/schemas/envelope';

/* ── 打分器本身（不花钱，一直跑）──────────────────────────────── */

function env(records: Array<{ domain: string; kind: string }>, intent: ParseEnvelope['intent'] = 'record'): ParseEnvelope {
  return { intent, domain: 'unknown', confidence: 1, records: records as never, clarifications: [], followUps: [] };
}

describe('打分器', () => {
  it('全对', () => {
    const c: ParseCase = { text: 'x', expect: { intent: 'record', records: [{ domain: 'sport', kind: 'run' }] } };
    const s = scoreCase(c, env([{ domain: 'sport', kind: 'run' }]));
    expect(s.passed).toBe(true);
    expect(s.kindAcc).toBe(1);
  });

  it('顺序不影响对错', () => {
    const c: ParseCase = {
      text: 'x',
      expect: { records: [{ domain: 'sport', kind: 'run' }, { domain: 'reading', kind: 'book_read' }] },
    };
    const s = scoreCase(c, env([{ domain: 'reading', kind: 'book_read' }, { domain: 'sport', kind: 'run' }]));
    expect(s.passed).toBe(true);
  });

  it('多出来的记录算错 —— 否则拆得越碎分越高', () => {
    const c: ParseCase = { text: 'x', expect: { records: [{ domain: 'sport', kind: 'run' }] } };
    const s = scoreCase(c, env([
      { domain: 'sport', kind: 'run' },
      { domain: 'state', kind: 'mood' },
    ]));
    expect(s.passed).toBe(false);
    expect(s.extra).toEqual(['state/mood']);
  });

  it('同一条实际结果不会被算两次', () => {
    const c: ParseCase = {
      text: 'x',
      expect: { records: [{ domain: 'sport', kind: 'run' }, { domain: 'sport', kind: 'run' }] },
    };
    const s = scoreCase(c, env([{ domain: 'sport', kind: 'run' }]));
    expect(s.kindAcc).toBe(0.5);
    expect(s.missing).toEqual(['sport/run']);
  });

  it('域对但 kind 错，域分仍拿到', () => {
    const c: ParseCase = { text: 'x', expect: { records: [{ domain: 'sport', kind: 'run' }] } };
    const s = scoreCase(c, env([{ domain: 'sport', kind: 'walk' }]));
    expect(s.domainAcc).toBe(1);
    expect(s.kindAcc).toBe(0);
    expect(s.passed).toBe(false);
  });

  it('意图不符算没过', () => {
    const c: ParseCase = { text: 'x', expect: { intent: 'plan', records: [] } };
    const s = scoreCase(c, env([], 'record'));
    expect(s.intentOk).toBe(false);
    expect(s.passed).toBe(false);
  });

  it('期望为空、实际为空 → 通过', () => {
    const c: ParseCase = { text: 'x', expect: { intent: 'query', records: [] } };
    expect(scoreCase(c, env([], 'query')).passed).toBe(true);
  });

  it('解析失败（没有信封）算全错', () => {
    const c: ParseCase = { text: 'x', expect: { records: [{ domain: 'sport', kind: 'run' }] } };
    const s = scoreCase(c, undefined);
    expect(s.kindAcc).toBe(0);
    expect(s.passed).toBe(false);
  });

  it('汇总与表格', () => {
    const run = scoreRun(
      [
        { text: 'a', expect: { records: [{ domain: 'sport', kind: 'run' }] } },
        { text: 'b', expect: { records: [{ domain: 'reading', kind: 'book_read' }] } },
      ],
      [env([{ domain: 'sport', kind: 'run' }]), env([{ domain: 'skill', kind: 'skill_practice' }])],
    );
    expect(run.n).toBe(2);
    expect(run.passRate).toBe(0.5);
    expect(formatRunScore(run)).toContain('未通过');
  });
});

/* ── 真实模型（花钱，默认跳过）────────────────────────────────── */

const RUN = process.env.PARSE_EVAL === '1';
const BASE = process.env.PARSE_EVAL_BASE ?? '';
const KEY = process.env.PARSE_EVAL_KEY ?? '';
const MODEL = process.env.PARSE_EVAL_MODEL ?? '';
const MIN = Number(process.env.PARSE_EVAL_MIN ?? '0.8');

describe.skipIf(!RUN)('解析准确率（真实模型）', () => {
  it(
    `语料 ${PARSE_CASES.length} 条`,
    async () => {
      const { createProvider } = await import('@/lib/providers');
      const { parseNarration } = await import('@/lib/llm/parse');

      const provider = createProvider({
        id: 'parse-eval',
        name: 'parse-eval',
        protocol: (process.env.PARSE_EVAL_PROTOCOL as 'openai' | 'anthropic') ?? 'openai',
        baseUrl: BASE,
        apiKey: KEY,
        headers: {},
        models: {},
        timeoutMs: 60_000,
        maxRetries: 1,
        dailyTokenBudget: null,
        tier: 'semi',
        channel: 'direct',
      });

      const envs: Array<ParseEnvelope | undefined> = [];
      const errors: string[] = [];
      for (const c of PARSE_CASES) {
        try {
          const out = await parseNarration({ provider, model: MODEL, text: c.text });
          envs.push(out.envelope);
        } catch (err) {
          // 单条失败不中断整轮 —— 不然一条鉴权错误会把 30 条全带崩
          envs.push(undefined);
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (errors.length === PARSE_CASES.length) {
        throw new Error(`全部 ${errors.length} 条调用都失败，第一条：${errors[0]}`);
      }

      const run = scoreRun(PARSE_CASES, envs);
      console.log('\n' + formatRunScore(run) + '\n');
      if (errors.length > 0) {
        console.log(`${errors.length} 条调用失败，第一条：${errors[0]}\n`);
      }

      expect(run.domainAcc).toBeGreaterThanOrEqual(MIN);
    },
    600_000,
  );
});
