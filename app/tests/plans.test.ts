import { describe, expect, it } from 'vitest';

import { extractFuturePlans } from '@/lib/capture/plans';
import { cleanPlanText, planDomain, planKind } from '@/lib/local/planned-todos';

describe('extractFuturePlans', () => {
  it('认出时间词 / 意愿词开头的未来动作', () => {
    expect(extractFuturePlans('我将要复习多元分析')).toEqual(['复习多元分析']);
    expect(extractFuturePlans('我明天要投论文')).toEqual(['投论文']);
    expect(extractFuturePlans('晚上要复习多元分析')).toEqual(['复习多元分析']);
    expect(extractFuturePlans('打算去爬山')).toEqual(['爬山']);
  });

  it('一句话里既记了事实又有计划，只捞计划', () => {
    const plans = extractFuturePlans('今天练了肩，我以后要学 Rust');
    expect(plans).toEqual(['学 Rust']);
  });

  it('问句、猜测、条件、否定都不算计划', () => {
    expect(extractFuturePlans('我明天要不要去爬山？')).toEqual([]);
    expect(extractFuturePlans('明天可能会下雨')).toEqual([]);
    expect(extractFuturePlans('如果明天要加班就算了')).toEqual([]);
    expect(extractFuturePlans('以后不用再提醒我')).toEqual([]);
  });

  it('没有未来表达就不捞', () => {
    expect(extractFuturePlans('今天跑了五公里')).toEqual([]);
    expect(extractFuturePlans('我这个月练了几次')).toEqual([]);
  });

  it('同一条动作只保留一次', () => {
    expect(extractFuturePlans('明天要复习，后天也要复习')).toEqual(['复习']);
  });
});

describe('cleanPlanText', () => {
  it('去掉时间词与意愿词，只留动作', () => {
    expect(cleanPlanText('明天要投论文')).toBe('投论文');
    expect(cleanPlanText('我将来要复习多元分析')).toBe('复习多元分析');
    expect(cleanPlanText('准备去爬山。')).toBe('爬山');
  });
});

describe('计划归属', () => {
  it('复习 → skill，跑步 → sport', () => {
    expect(planDomain('复习多元分析')).toBe('skill');
    expect(planKind('复习多元分析', 'skill')).toBe('skill_practice');
    expect(planDomain('跑五公里')).toBe('sport');
    expect(planKind('跑五公里', 'sport')).toBe('run');
  });
});
