/**
 * 发给模型的数据上下文 —— 按信任等级裁剪。
 *
 * 这里锁住两件事：
 *   ① **必须按域采样**。曾经用「全局最近 N 条」，结果运动/状态天天有，
 *      把更早的城市记录全挤出去，模型于是回答「我只看到泉州」。
 *   ② **信任等级必须真的起作用**。等级不够时文本不能发，私密与含他人
 *      姓名的记录整条不发，聚合字段只给统计量。
 */

import { describe, expect, it } from 'vitest';

import { buildScopedContext } from '@/lib/local/scoped-context';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 31);

function row(
  domain: string,
  kind: string,
  daysAgo: number,
  title: string,
  payload: Record<string, unknown> = {},
  extra: { note?: string | null; private?: boolean } = {},
): RecordRow {
  const t = NOW - daysAgo * DAY;
  return {
    id: `${domain}-${daysAgo}-${title}`,
    user_id: 'u',
    domain,
    kind,
    occurred_at: new Date(t).toISOString(),
    ended_at: null,
    tz: null,
    title,
    note: extra.note ?? null,
    payload,
    confidence: 1,
    needs_review: false,
    private: extra.private ?? false,
    sensitivity: 'S1',
    sensitivity_policy_version: '1.0.0',
    sensitivity_reasons: [],
    send_mode: 'numbers',
    source: 'manual',
    source_ref: null,
    created_at: new Date(t).toISOString(),
    updated_at: new Date(t).toISOString(),
    deleted_at: null,
  } as unknown as RecordRow;
}

const ctx = (records: RecordRow[], tier: 'trusted' | 'semi' | 'untrusted' = 'trusted') =>
  buildScopedContext({ records, tier, providerId: 'p-test' });

describe('按域采样', () => {
  it('近期记录再多，也不会挤掉更早的其他域', () => {
    const records: RecordRow[] = [];
    for (let i = 0; i < 100; i++) {
      records.push(row('sport', 'run', i, `跑步 ${i}`, { sport: 'run', distanceKm: 5 }));
    }
    records.push(row('geo', 'visit', 200, '泉州', { place: '泉州', days: 3 }));
    records.push(row('geo', 'visit', 210, '成都', { place: '成都', days: 5 }));
    records.push(row('geo', 'visit', 220, '厦门', { place: '厦门', days: 2 }));

    const out = ctx(records);

    expect(out.text).toContain('泉州');
    expect(out.text).toContain('成都');
    expect(out.text).toContain('厦门');
    expect(out.text).toContain('【城市】');
  });

  it('每个域最多取十几条，不会把上下文撑爆', () => {
    const records: RecordRow[] = [];
    for (let i = 0; i < 200; i++) {
      records.push(row('sport', 'run', i, `跑步 ${i}`, { sport: 'run' }));
    }
    const scope = buildScopedContext({
      records,
      tier: 'trusted',
      providerId: 'p-test',
      perDomain: 5,
    });
    const lines = scope.text.split('\n').filter((l) => l.startsWith('- '));
    expect(lines.length).toBe(5);
    // 要告诉模型"还有更多"
    expect(scope.text).toContain('以下是最近 5 条');
  });

  it('带出地名等标识字段，而不是只有数字', () => {
    const out = ctx([row('geo', 'visit', 10, '青岛', { place: '青岛', days: 3 })]);
    expect(out.text).toContain('青岛');
    expect(out.text).toContain('3');
  });

  it('空库给出明确提示', () => {
    expect(ctx([]).text).toBe('（没有可以发送的记录）');
  });

  it('按域分组，顺序稳定（记录多的域在前）', () => {
    const records = [
      row('sport', 'run', 1, '跑步', { sport: 'run' }),
      row('sport', 'run', 2, '跑步', { sport: 'run' }),
      row('geo', 'visit', 3, '泉州', { place: '泉州' }),
    ];
    const out = ctx(records);
    expect(out.text.indexOf('【健身】')).toBeLessThan(out.text.indexOf('【城市】'));
  });
});

describe('信任等级真的起作用', () => {
  const city = () => row('geo', 'visit', 10, '泉州', { place: '泉州', days: 3, purpose: 'travel' });

  it('trusted：地名与备注都发', () => {
    const out = ctx([city()], 'trusted');
    expect(out.text).toContain('泉州');
    expect(out.counts.masked).toBe(1);
    expect(out.mode).toBe('masked');
  });

  it('semi：地名不发，只发数值与分类标签', () => {
    const out = ctx([city()], 'semi');
    expect(out.text).not.toContain('泉州');
    expect(out.text).toContain('3'); // 停留天数
    expect(out.text).toContain('旅行'); // purpose 是分类标签，可以发
    expect(out.counts.numbers).toBe(1);
    expect(out.mode).toBe('numbers');
  });

  it('semi：备注不发', () => {
    const out = ctx(
      [row('geo', 'visit', 10, '泉州', { place: '泉州' }, { note: '西街夜市很上瘾' })],
      'semi',
    );
    expect(out.text).not.toContain('西街夜市');
  });

  it('untrusted：文本同样不发', () => {
    const out = ctx([city()], 'untrusted');
    expect(out.text).not.toContain('泉州');
    expect(out.counts.numbers).toBe(1);
  });

  it('私密记录整条不发', () => {
    const out = ctx([row('geo', 'visit', 10, '泉州', { place: '泉州' }, { private: true })]);
    expect(out.text).not.toContain('泉州');
    expect(out.withheld).toBe(1);
    expect(out.counts.none).toBe(1);
  });

  it('含他人姓名的记录整条不发', () => {
    const records = [
      row('social', 'meet', 5, '见朋友', { personName: '小王' }, { note: '和小王聊了行业' }),
    ];
    const scope = buildScopedContext({
      records,
      tier: 'trusted',
      providerId: 'p-test',
      userTerms: [{ term: '小王', category: 'person', strength: 'strong' }],
    });
    expect(scope.withheld).toBe(1);
    expect(scope.text).not.toContain('小王');
  });

  it('聚合字段只给统计量，不给单条值', () => {
    const records = [
      row('geo', 'visit', 10, '泉州', { place: '泉州', days: 3, cost: 1280 }),
      row('geo', 'visit', 20, '泉州', { place: '泉州', days: 5, cost: 3200 }),
      row('geo', 'visit', 30, '泉州', { place: '泉州', days: 2, cost: 1000 }),
    ];
    const out = ctx(records, 'trusted');
    // 单条记录没发出去 —— 也就没有「花费 1280」这种逐条写法
    expect(out.text).not.toContain('花费 1280');
    expect(out.counts.aggregate).toBe(3);
    // 统计量通道里有这组数据
    expect(out.text).toContain('聚合统计');
    expect(out.text).toContain('泉州');
    expect(out.text).toContain('均值');
  });

  it('分组行始终给，但聚合档字段的统计量在样本不足时不给', () => {
    const records = [
      row('geo', 'visit', 10, '泉州', { place: '泉州', days: 3, cost: 1280 }),
      row('geo', 'visit', 20, '成都', { place: '成都', days: 5, cost: 3200 }),
    ];
    const out = ctx(records, 'trusted');
    // 城市名与次数是 masked 档的信息，给
    expect(out.text).toContain('泉州');
    expect(out.text).toContain('成都');
    // 但一条记录的花费统计等于把那条记录发出去，不给
    expect(out.text).not.toContain('1280');
    expect(out.text).not.toContain('3200');
  });

  it('心理状态类记录整体走聚合', () => {
    const records = [
      row('state', 'mood', 1, '还行', { mood: 2, stress: 1, sleepHours: 6 }),
      row('state', 'mood', 2, '不错', { mood: 3, stress: 2, sleepHours: 7 }),
      row('state', 'mood', 3, '挺好', { mood: 4, stress: 1, sleepHours: 7 }),
      row('state', 'mood', 4, '一般', { mood: 5, stress: 2, sleepHours: 8 }),
    ];
    const out = ctx(records, 'trusted');
    expect(out.text).toContain('聚合统计');
    expect(out.text).toContain('均值 3.5');
    // 情绪值只出现在统计里，不作为单条
    expect(out.text.split('\n').filter((l) => l.startsWith('- ')).length).toBe(0);
  });
});
