/**
 * 隐私层测试（T14 评估器 + T15 脱敏器）。
 */

import { describe, expect, it } from 'vitest';

import { evaluate } from '@/lib/sensitivity/evaluate';
import { TIER_CEILING } from '@/lib/sensitivity/evaluate';
import { redact, coarseTime, PlaceholderMap, deriveSalt } from '@/lib/redact';
import { isValidCnId, luhnOk } from '@/lib/redact/patterns';

// 校验位有效的身份证（GB 11643 标准示例）
const VALID_ID = '11010519491231002X';
// Luhn 有效的卡号
const VALID_CARD = '4111111111111111';

describe('校验位（§26.2）', () => {
  it('身份证校验位', () => {
    expect(isValidCnId(VALID_ID)).toBe(true);
    expect(isValidCnId('11010519491231002Y')).toBe(false);
    expect(isValidCnId('1101051949123100')).toBe(false);
  });

  it('银行卡 Luhn', () => {
    expect(luhnOk(VALID_CARD)).toBe(true);
    expect(luhnOk('4111111111111112')).toBe(false);
  });
});

describe('脱敏器（§26）', () => {
  it('结构化标识符被替换', () => {
    const r = redact(`我的身份证是 ${VALID_ID}，卡号 ${VALID_CARD}`, {
      providerId: 'p1',
    });
    expect(r.text).not.toContain(VALID_ID);
    expect(r.text).not.toContain(VALID_CARD);
    expect(r.counts.ID).toBe(1);
    expect(r.counts.CARD).toBe(1);
  });

  it('校验位不过就放行 —— 宁可漏不可误伤', () => {
    const bad = '11010519491231002Y';
    const r = redact(`编号 ${bad}`, { providerId: 'p1' });
    expect(r.text).toContain(bad);
    expect(r.counts.ID ?? 0).toBe(0);
  });

  it('订单号不会被当成银行卡', () => {
    const order = '1234567890123456';
    expect(luhnOk(order)).toBe(false);
    const r = redact(`订单号 ${order}`, { providerId: 'p1' });
    expect(r.text).toContain(order);
  });

  it('手机号与邮箱', () => {
    const r = redact('联系 13812345678 或 a.b@example.com', { providerId: 'p1' });
    expect(r.text).not.toContain('13812345678');
    expect(r.text).not.toContain('a.b@example.com');
  });

  it('金额被替换并保留量级', () => {
    const r = redact('收入 ¥12,345 元', { providerId: 'p1' });
    expect(r.text).not.toContain('12,345');
    expect(r.text).toContain('万级');
  });

  it('用户词典命中', () => {
    const r = redact('今天和老王去爬山', {
      providerId: 'p1',
      userTerms: [
        { term: '老王', category: 'person', strength: 'strong', reversible: true },
      ],
    });
    expect(r.text).not.toContain('老王');
    // person 类词条映射到 PERSON 占位符
    expect(r.counts.PERSON).toBe(1);
  });

  it('内置敏感词命中', () => {
    const r = redact('最近有点抑郁症', { providerId: 'p1' });
    expect(r.text).not.toContain('抑郁');
    expect(r.counts.TERM).toBe(1);
  });

  it('机构名与地名能被识别', () => {
    const r = redact('我在深圳的某某科技有限公司上班', { providerId: 'p1' });
    expect(r.text).not.toContain('某某科技');
    expect(r.text).not.toContain('深圳');
  });

  it('引号内的专名', () => {
    const r = redact('在看《人类简史》', { providerId: 'p1' });
    expect(r.text).not.toContain('人类简史');
  });

  it('占位符带类型，模型才知道那是公司名', () => {
    const r = redact('在某某科技工作', { providerId: 'p1' });
    expect(r.text).toContain('[PII_ORG_');
  });

  it('同一真实值在同一接入点内占位符一致', () => {
    const opts = {
      providerId: 'p1',
      userTerms: [
        { term: '老王', category: 'person' as const, strength: 'strong' as const },
      ],
    };
    const a = redact('老王来了', opts);
    const b = redact('老王走了', opts);
    const ph = /\[PII_PERSON_\d+\]/.exec(a.text)?.[0];
    expect(ph).toBeDefined();
    expect(b.text).toContain(ph as string);
  });

  it('分盐：不可逆占位符跨接入点不同，可关联性被切断', () => {
    const terms = [
      { term: '抑郁', category: 'secret' as const, strength: 'strong' as const, reversible: false },
    ];
    const a = redact('最近有点抑郁', { providerId: 'p1', userTerms: terms });
    const b = redact('最近有点抑郁', { providerId: 'p2', userTerms: terms });
    // 哈希占位符含盐 → 不同接入点看到不同标识，无法跨服务商关联
    expect(a.text).not.toBe(b.text);
    // 同一接入点内仍然一致
    const a2 = redact('最近有点抑郁', { providerId: 'p1', userTerms: terms });
    expect(a2.text).toBe(a.text);
    expect(deriveSalt('p1')).not.toBe(deriveSalt('p2'));
  });

  it('可以还原占位符', () => {
    const map = new PlaceholderMap('salt');
    const r = redact('联系 13812345678', { providerId: 'p1', map });
    expect(r.text).toContain('[PII_PHONE_');
    expect(map.restore(r.text)).toBe('联系 13812345678');
  });

  it('不可逆术语无法还原', () => {
    const map = new PlaceholderMap('salt');
    const r = redact('最近有点抑郁症', { providerId: 'p1', map });
    expect(map.restore(r.text)).not.toContain('抑郁');
  });

  it('人名命中会被报告出来，供评估器判定第三方姓名', () => {
    const r = redact('和老王吵架了', {
      providerId: 'p1',
      userTerms: [{ term: '老王', category: 'person', strength: 'strong' }],
    });
    expect(r.personCount).toBe(1);
    expect(r.personValues).toContain('老王');
  });

  it('重叠片段只保留优先级高的', () => {
    const r = redact(`身份证 ${VALID_ID}`, {
      providerId: 'p1',
      userTerms: [
        { term: VALID_ID, category: 'secret', strength: 'strong' },
      ],
    });
    // 同一个片段不会被替换两次
    expect(r.text.match(/\[PII_/g)?.length).toBe(1);
  });

  it('空文本不炸', () => {
    const r = redact('', { providerId: 'p1' });
    expect(r.text).toBe('');
    expect(r.total).toBe(0);
  });
});

describe('时间粗化（§24.2）', () => {
  it('小时粒度抹掉分钟', () => {
    const d = coarseTime('2026-10-30T03:47:12+08:00', 'hour');
    expect(d.getMinutes()).toBe(0);
    expect(d.getHours()).toBe(3);
  });

  it('天粒度抹掉时分', () => {
    const d = coarseTime('2026-10-30T03:47:12+08:00', 'day');
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
  });
});

describe('敏感度评估器（§25.4）', () => {
  const base = {
    domain: 'sport' as const,
    source: { type: 'manual' as const },
    providerTier: 'trusted' as const,
  };

  it('取已声明字段的最高级别', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run', distanceKm: 5 },
    });
    expect(v.level).toBe('S1');
  });

  it('未声明字段被排除并留下原因', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run', hrAvg: 72 },
    });
    expect(v.excludedFields).toEqual(['hrAvg']);
    expect(v.reasons.join()).toContain('undeclared:hrAvg');
  });

  it('自由文本至少按 S2 处理', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run' },
      note: '今天天气不错',
    });
    expect(v.hasFreeText).toBe(true);
    expect(['S2', 'S3', 'S4']).toContain(v.level);
    expect(v.reasons.join()).toContain('freeText');
  });

  it('自由文本里有身份证 → S4', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run' },
      note: `身份证 ${VALID_ID}`,
      redact: { counts: { ID: 1 }, personCount: 0 },
    });
    expect(v.level).toBe('S4');
  });

  it('两个名称类准标识符 → 升一级', () => {
    const v = evaluate({
      ...base,
      domain: 'stage' as const,
      payload: {
        track: 'career',
        stageTitle: '某某科技',
        org: '某某科技',
        role: '后端工程师',
      },
    });
    expect(v.quasi.strong).toBeGreaterThanOrEqual(2);
    expect(v.reasons.join()).toContain('quasi×');
  });

  it('第三方姓名 → 升一级且一律不发', () => {
    const v = evaluate({
      ...base,
      domain: 'social' as const,
      payload: { personName: '老王', activity: 'meet' },
      redact: { counts: { PERSON: 1 }, personCount: 1 },
    });
    expect(v.sendMode).toBe('none');
    expect(v.reasons.join()).toContain('thirdPartyName');
  });

  it('第三方姓名策略设为 keep 时不强制不发', () => {
    const v = evaluate({
      ...base,
      domain: 'social' as const,
      payload: { personName: '老王', activity: 'meet' },
      redact: { counts: { PERSON: 1 }, personCount: 1 },
      thirdPartyNamePolicy: 'keep',
    });
    expect(v.sendMode).not.toBe('none');
  });

  it('标为私密 → 不发', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run' },
      isPrivate: true,
    });
    expect(v.sendMode).toBe('none');
  });

  it('导入源基线不得低于', () => {
    const v = evaluate({
      ...base,
      payload: { sport: 'run' },
      source: { type: 'import', baseLevel: 'S3', importerId: 'calendar' },
    });
    expect(v.level).toBe('S3');
  });

  it('心理状态带聚合类指标 → 强制走聚合', () => {
    const v = evaluate({
      ...base,
      domain: 'state' as const,
      payload: { mood: 3 },
    });
    expect(v.sendMode).toBe('aggregate');
  });

  it('只有睡眠（数值类）时不必聚合', () => {
    const v = evaluate({
      ...base,
      domain: 'state' as const,
      payload: { sleepHours: 7 },
    });
    expect(v.sendMode).not.toBe('aggregate');
  });

  it('信任等级决定最松能发到什么程度', () => {
    expect(TIER_CEILING.trusted).toBe('masked');
    expect(TIER_CEILING.semi).toBe('numbers');
    expect(TIER_CEILING.untrusted).toBe('numbers');
  });

  it('第三方接入点发不出文本', () => {
    const v = evaluate({
      ...base,
      domain: 'sport' as const,
      payload: { sport: 'run' },
      note: '随便写点什么',
      providerTier: 'semi',
    });
    // semi 的上限是 numbers —— 不发文本
    expect(['numbers', 'aggregate', 'none']).toContain(v.sendMode);
    expect(v.sendMode).not.toBe('masked');
  });

  it('可信接入点可以发脱敏后的文本', () => {
    const v = evaluate({
      ...base,
      domain: 'sport' as const,
      payload: { sport: 'run' },
      note: '随便写点什么',
      providerTier: 'trusted',
    });
    expect(v.sendMode).toBe('masked');
  });
});
