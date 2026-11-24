/**
 * 字段值的确定性归一化。
 *
 * 模型常把「半小时」「五公里」「七个小时」「1.2 万」原样写进数字字段。
 * 这些换算本地做，比再问一次模型便宜也更准。
 */

import { describe, expect, it } from 'vitest';

import { cnToNumber, coerceFieldValue } from '@/lib/llm/normalize-values';

describe('中文数字', () => {
  it('个位数与十位', () => {
    expect(cnToNumber('五')).toBe(5);
    expect(cnToNumber('十')).toBe(10);
    expect(cnToNumber('十二')).toBe(12);
    expect(cnToNumber('二十')).toBe(20);
    expect(cnToNumber('两')).toBe(2);
  });

  it('百与千', () => {
    expect(cnToNumber('一百二十')).toBe(120);
    expect(cnToNumber('两千')).toBe(2000);
    expect(cnToNumber('三百零五')).toBe(305);
  });

  it('小数', () => {
    expect(cnToNumber('三点五')).toBe(3.5);
  });

  it('阿拉伯数字原样', () => {
    expect(cnToNumber('70.4')).toBe(70.4);
    expect(cnToNumber('-3')).toBe(-3);
  });

  it('认不出返回 null', () => {
    expect(cnToNumber('很多')).toBeNull();
    expect(cnToNumber('')).toBeNull();
  });
});

describe('时长归一化', () => {
  const minutes = (s: string) => coerceFieldValue('durationMin', s);

  it('半小时', () => {
    expect(minutes('半小时')).toBe(30);
    expect(minutes('半个小时')).toBe(30);
  });

  it('一个半小时 / 两个小时', () => {
    expect(minutes('一个半小时')).toBe(90);
    expect(minutes('两个小时')).toBe(120);
  });

  it('小时加分钟', () => {
    expect(minutes('1小时20分')).toBe(80);
    expect(minutes('一小时二十分钟')).toBe(80);
  });

  it('纯分钟', () => {
    expect(minutes('45分钟')).toBe(45);
    expect(minutes('四十五分钟')).toBe(45);
  });

  it('数字原样通过', () => {
    expect(coerceFieldValue('durationMin', 60)).toBe(60);
  });
});

describe('距离与体重', () => {
  it('公里与米', () => {
    expect(coerceFieldValue('distanceKm', '五公里')).toBe(5);
    expect(coerceFieldValue('distanceKm', '5km')).toBe(5);
    expect(coerceFieldValue('distanceKm', '5000米')).toBe(5);
  });

  it('公斤与斤', () => {
    expect(coerceFieldValue('weightKg', '70.4公斤')).toBe(70.4);
    expect(coerceFieldValue('weightKg', '141斤')).toBe(70.5);
  });
});

describe('金额与睡眠', () => {
  it('万与千', () => {
    expect(coerceFieldValue('amount', '1.2万')).toBe(12000);
    expect(coerceFieldValue('amount', '3000')).toBe(3000);
    expect(coerceFieldValue('amount', '1280 元')).toBe(1280);
  });

  it('睡眠小时', () => {
    expect(coerceFieldValue('sleepHours', '七小时')).toBe(7);
    expect(coerceFieldValue('sleepHours', '七个半小时')).toBe(7.5);
    expect(coerceFieldValue('sleepHours', '90分钟')).toBe(1.5);
  });
});

describe('不该动的东西', () => {
  it('非数字字段原样返回', () => {
    expect(coerceFieldValue('title', '原则')).toBe('原则');
    expect(coerceFieldValue('place', '杭州')).toBe('杭州');
  });

  it('认不出的文字不瞎猜', () => {
    expect(coerceFieldValue('durationMin', '一会儿')).toBe('一会儿');
    expect(coerceFieldValue('weightKg', '')).toBe('');
    expect(coerceFieldValue('rating', null)).toBeNull();
  });

  it('布尔与数组原样', () => {
    expect(coerceFieldValue('isPb', true)).toBe(true);
    expect(coerceFieldValue('tags', ['a', 'b'])).toEqual(['a', 'b']);
  });
});
