/**
 * 解析准确率的打分器。
 *
 * 没有这个，改提示词就是盲改 —— 没人知道是变好还是变差。
 *
 * 口径说明：
 *   · 只比「域 + kind」，不比对字段值（字段靠 schema 校验，另有口径）
 *   · 多事项按**多重集合**匹配，顺序不影响对错
 *   · 多出来的记录算错（否则模型把一句话拆成八条也能拿高分）
 */

import type { ParseEnvelope } from './schemas/envelope';

export type ExpectedIntent = 'record' | 'plan' | 'query' | 'meta';

export interface ExpectedRecord {
  domain: string;
  kind: string;
}

export interface ParseCase {
  text: string;
  expect: {
    intent?: ExpectedIntent;
    records: ExpectedRecord[];
  };
}

export interface CaseScore {
  text: string;
  /** 没声明期望时是 null */
  intentOk: boolean | null;
  /** 命中 / 期望条数 */
  domainAcc: number;
  kindAcc: number;
  missing: string[];
  extra: string[];
  passed: boolean;
}

export interface RunScore {
  n: number;
  intentAcc: number;
  domainAcc: number;
  kindAcc: number;
  passRate: number;
  cases: CaseScore[];
}

const pair = (r: { domain?: string; kind?: string }) => `${r.domain ?? '?'}/${r.kind ?? '?'}`;

export function scoreCase(c: ParseCase, env: ParseEnvelope | undefined): CaseScore {
  const expected = c.expect.records.map(pair);
  const actual = (env?.records ?? []).map(pair);

  const { matchedDomains, matchedKinds, missing, extra } = matchMultiset(expected, actual);

  const intentOk = c.expect.intent ? env?.intent === c.expect.intent : null;
  const kindAcc = expected.length === 0 ? (actual.length === 0 ? 1 : 0) : matchedKinds / expected.length;
  const domainAcc = expected.length === 0 ? (actual.length === 0 ? 1 : 0) : matchedDomains / expected.length;

  return {
    text: c.text,
    intentOk,
    domainAcc,
    kindAcc,
    missing,
    extra,
    passed:
      kindAcc === 1 &&
      domainAcc === 1 &&
      extra.length === 0 &&
      missing.length === 0 &&
      intentOk !== false,
  };
}

/** 多重集合匹配：一对一的消费，不会同一条实际结果被算两次 */
function matchMultiset(expected: string[], actual: string[]) {
  const used = new Set<number>();
  const missing: string[] = [];
  let matchedKinds = 0;

  for (const want of expected) {
    const i = actual.findIndex((a, idx) => !used.has(idx) && a === want);
    if (i >= 0) {
      used.add(i);
      matchedKinds += 1;
    } else {
      missing.push(want);
    }
  }

  const extra = actual.filter((_, idx) => !used.has(idx));

  // 域命中：expected 里每条的 domain 在 actual 中是否出现（独立计数）
  const usedDomains = new Set<number>();
  let matchedDomains = 0;
  for (const want of expected) {
    const d = want.split('/')[0];
    const i = actual.findIndex((a, idx) => !usedDomains.has(idx) && a.split('/')[0] === d);
    if (i >= 0) {
      usedDomains.add(i);
      matchedDomains += 1;
    }
  }

  return { matchedDomains, matchedKinds, missing, extra };
}

export function scoreRun(
  cases: ParseCase[],
  envs: Array<ParseEnvelope | undefined>,
): RunScore {
  const scored = cases.map((c, i) => scoreCase(c, envs[i]));

  const withIntent = scored.filter((s) => s.intentOk !== null);
  const avg = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

  return {
    n: scored.length,
    intentAcc: avg(withIntent.map((s) => (s.intentOk ? 1 : 0))),
    domainAcc: avg(scored.map((s) => s.domainAcc)),
    kindAcc: avg(scored.map((s) => s.kindAcc)),
    passRate: avg(scored.map((s) => (s.passed ? 1 : 0))),
    cases: scored,
  };
}

/** 控制台表格 —— 跑评测时打印 */
export function formatRunScore(run: RunScore): string {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const lines = [
    `用例 ${run.n} 条`,
    `意图 ${pct(run.intentAcc)} · 域 ${pct(run.domainAcc)} · kind ${pct(run.kindAcc)} · 全对 ${pct(run.passRate)}`,
  ];

  const failed = run.cases.filter((c) => !c.passed);
  if (failed.length > 0) {
    lines.push('', '未通过：');
    for (const f of failed.slice(0, 20)) {
      const bits: string[] = [];
      if (f.missing.length > 0) bits.push(`缺 ${f.missing.join(' ')}`);
      if (f.extra.length > 0) bits.push(`多 ${f.extra.join(' ')}`);
      if (f.intentOk === false) bits.push('意图不符');
      lines.push(`  · ${f.text} —— ${bits.join('；')}`);
    }
  }

  return lines.join('\n');
}
