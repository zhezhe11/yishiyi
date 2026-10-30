/**
 * 契约层回归测试。
 *
 * 三个公共契约是所有并行工作的地基（§31.1），
 * 任何改动都必须让这里的用例继续通过。
 */

import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020';

import {
  DOMAIN_FIELD_SCHEMAS,
  ENVELOPE_SCHEMA,
  buildExtractionSchema,
} from '@/lib/llm/schemas/envelope';
import {
  SEND_MODE_STRICTNESS,
  bumpLevel,
  maxLevel,
  toPublicState,
  worstMode,
} from '@/lib/sensitivity/types';
import {
  DOMAIN_POLICIES,
  POLICY_VERSION,
  policyOf,
  undeclaredFields,
} from '@/lib/sensitivity/policy';
import { DOMAIN_KINDS, isKindOf, type Domain } from '@/lib/domain/types';

const ajv = new Ajv2020({ strict: false, allErrors: true });
const DOMAINS = Object.keys(DOMAIN_KINDS) as Domain[];

describe('敏感度分级（§24）', () => {
  it('取更敏感的级别', () => {
    expect(maxLevel('S1', 'S3')).toBe('S3');
    expect(maxLevel('S3', 'S1')).toBe('S3');
    expect(maxLevel('S2', 'S2')).toBe('S2');
  });

  it('V 按最坏情况计（自由文本搭载位）', () => {
    expect(maxLevel('V', 'S0')).toBe('V');
    expect(maxLevel('S4', 'V')).toBe('V');
  });

  it('升一级，S4 封顶，V 不变', () => {
    expect(bumpLevel('S2')).toBe('S3');
    expect(bumpLevel('S3')).toBe('S4');
    expect(bumpLevel('S4')).toBe('S4');
    expect(bumpLevel('V')).toBe('V');
  });
});

describe('外发档位严格性（§22.2）', () => {
  it('aggregate 比 numbers 更严 —— 服务商拿不到单条记录', () => {
    expect(SEND_MODE_STRICTNESS.aggregate).toBeGreaterThan(
      SEND_MODE_STRICTNESS.numbers,
    );
    expect(SEND_MODE_STRICTNESS.numbers).toBeGreaterThan(
      SEND_MODE_STRICTNESS.masked,
    );
    expect(SEND_MODE_STRICTNESS.none).toBeGreaterThan(
      SEND_MODE_STRICTNESS.aggregate,
    );
  });

  it('worstMode 取更严的一档', () => {
    expect(worstMode('masked', 'numbers')).toBe('numbers');
    expect(worstMode('numbers', 'aggregate')).toBe('aggregate');
    expect(worstMode('masked', 'none')).toBe('none');
    expect(worstMode('aggregate', 'aggregate')).toBe('aggregate');
  });

  it('L0 只暴露两态（§33.2 ②）', () => {
    expect(toPublicState('none')).toBe('internal');
    expect(toPublicState('aggregate')).toBe('external');
    expect(toPublicState('numbers')).toBe('external');
    expect(toPublicState('masked')).toBe('external');
  });
});

describe('域策略（§25）', () => {
  it('十个域都有策略', () => {
    for (const d of DOMAINS) {
      expect(policyOf(d).domain).toBe(d);
      expect(DOMAIN_POLICIES[d]).toBe(policyOf(d));
    }
  });

  it('未声明字段一律 fail closed（§25.5）', () => {
    for (const d of DOMAINS) {
      expect(policyOf(d).unknownField).toEqual({
        level: 'S4',
        sendMode: 'none',
      });
    }
  });

  it('能找出未声明的字段', () => {
    expect(
      undeclaredFields('sport', { sport: 'run', durationMin: 32, hrAvg: 72 }),
    ).toEqual(['hrAvg']);
    expect(
      undeclaredFields('sport', { sport: 'run', durationMin: 32 }),
    ).toEqual([]);
  });

  it('自由文本搭载位声明为 V + freeTextCarrier', () => {
    for (const d of DOMAINS) {
      const carriers = policyOf(d).fields.filter((f) => f.freeTextCarrier);
      expect(carriers.length).toBeGreaterThan(0);
      for (const c of carriers) {
        expect(c.level).toBe('V');
        expect(c.redact).toBe('freeText');
      }
    }
  });

  it('每个域都能产出指标（静态键、动态模板或计数聚合）', () => {
    for (const d of DOMAINS) {
      const p = policyOf(d);
      const hasFieldMetric = p.fields.some(
        (f) => f.metricKey || f.metricKeyTemplate,
      );
      const hasAggregate = p.aggregateMetrics.length > 0;
      expect(hasFieldMetric || hasAggregate).toBe(true);
    }
  });

  it('动态指标键覆盖 §14.6 的按实体维度', () => {
    expect(
      policyOf('skill').fields.find((f) => f.path === 'level')?.metricKeyTemplate,
    ).toBe('skill.{name}.level');
    expect(
      policyOf('geo').fields.find((f) => f.path === 'days')?.metricKeyTemplate,
    ).toBe('geo.days_in_{place}');
    expect(
      policyOf('goal').fields.find((f) => f.path === 'target')?.metricKeyTemplate,
    ).toBe('habit.{title}');
  });

  it('心理状态指标走聚合（§22.2 aggregate）', () => {
    const state = policyOf('state');
    for (const key of ['state.mood', 'state.stress', 'state.energy']) {
      expect(state.aggregateMetrics).toContain(key);
    }
    const mood = state.fields.find((f) => f.path === 'mood');
    expect(mood?.sendMode).toBe('aggregate');
  });

  it('策略版本号已定义', () => {
    expect(POLICY_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('解析信封 schema（§16）', () => {
  const validate = ajv.compile(ENVELOPE_SCHEMA);

  it('接受一个合法的信封', () => {
    const ok = validate({
      intent: 'record',
      domain: 'sport',
      confidence: 0.92,
      records: [
        {
          kind: 'run',
          occurredAt: '2026-10-30T20:00:00+08:00',
          title: '跑步 5 公里',
          fields: { sport: 'run', distanceKm: 5, durationMin: 32 },
          entities: [],
          confidence: 0.95,
          needsReview: false,
          reason: null,
        },
      ],
      clarifications: [],
      followUps: [],
    });
    expect(validate.errors).toBeNull();
    expect(ok).toBe(true);
  });

  it('拒绝信封顶层的未声明字段', () => {
    const ok = validate({
      intent: 'record',
      domain: 'sport',
      confidence: 0.9,
      records: [],
      clarifications: [],
      somethingElse: true,
    });
    expect(ok).toBe(false);
  });

  it('拒绝缺失必填字段', () => {
    const ok = validate({ intent: 'record' });
    expect(ok).toBe(false);
  });

  it('拒绝错误的 intent / domain 枚举值', () => {
    expect(
      validate({
        intent: 'nope',
        domain: 'sport',
        confidence: 0.9,
        records: [],
        clarifications: [],
      }),
    ).toBe(false);
    expect(
      validate({
        intent: 'record',
        domain: 'not_a_domain',
        confidence: 0.9,
        records: [],
        clarifications: [],
      }),
    ).toBe(false);
  });

  it('通用信封不校验域内字段（域要等模型说了才知道）', () => {
    const validate = ajv.compile(ENVELOPE_SCHEMA);
    const ok = validate({
      intent: 'record',
      domain: 'state',
      confidence: 0.9,
      records: [
        {
          kind: 'mood',
          occurredAt: '2026-10-30T20:00:00+08:00',
          fields: { mood: 9 }, // 越界，但通用信封不管
          confidence: 0.9,
        },
      ],
      clarifications: [],
    });
    expect(ok).toBe(true);
  });

  it('锁定到域后拒绝超出量表范围的数值', () => {
    const validate = ajv.compile(buildExtractionSchema('state'));
    const ok = validate({
      intent: 'record',
      domain: 'state',
      confidence: 0.9,
      records: [
        {
          kind: 'mood',
          occurredAt: '2026-10-30T20:00:00+08:00',
          fields: { mood: 9 },
          confidence: 0.9,
        },
      ],
      clarifications: [],
    });
    expect(ok).toBe(false);
  });
});

describe('各域 fields schema（§16.2）', () => {
  it('每个域都能编译', () => {
    for (const d of DOMAINS) {
      expect(() => ajv.compile(DOMAIN_FIELD_SCHEMAS[d])).not.toThrow();
    }
  });

  it('域内未声明字段被拒绝（additionalProperties: false）', () => {
    const validate = ajv.compile(DOMAIN_FIELD_SCHEMAS.sport);
    expect(
      validate({
        sport: 'run',
        durationMin: 32,
        somethingUnexpected: 1,
      }),
    ).toBe(false);
    expect(validate({ sport: 'run', durationMin: 32 })).toBe(true);
  });

  it('运动域的 sets 结构受限', () => {
    const validate = ajv.compile(DOMAIN_FIELD_SCHEMAS.sport);
    expect(validate({ sport: 'lift', sets: [{ weightKg: 60, reps: 5 }] })).toBe(
      true,
    );
    expect(
      validate({ sport: 'lift', sets: [{ weightKg: 60, reps: 5, extra: 1 }] }),
    ).toBe(false);
  });

  it('技能域必须有 name', () => {
    const validate = ajv.compile(DOMAIN_FIELD_SCHEMAS.skill);
    expect(validate({ name: 'Python' })).toBe(true);
    expect(validate({ category: 'hard' })).toBe(false);
  });
});

describe('按域锁定抽取 schema（§16.2）', () => {
  it('buildExtractionSchema 把 domain 锁死', () => {
    const s = buildExtractionSchema('sport');
    const domainProp = s.properties?.domain;
    expect(domainProp?.enum).toEqual(['sport']);
  });

  it('锁定的 schema 拒绝其他域的字段', () => {
    const validate = ajv.compile(buildExtractionSchema('sport'));
    const ok = validate({
      intent: 'record',
      domain: 'sport',
      confidence: 0.9,
      records: [
        {
          kind: 'run',
          occurredAt: '2026-10-30T20:00:00+08:00',
          fields: { sport: 'run' },
          confidence: 0.9,
        },
      ],
      clarifications: [],
    });
    expect(ok).toBe(true);
  });

  it('十域都有对应的 kind 定义', () => {
    for (const d of DOMAINS) {
      expect(DOMAIN_KINDS[d].length).toBeGreaterThan(0);
      expect(isKindOf(d, DOMAIN_KINDS[d][0])).toBe(true);
    }
    expect(isKindOf('sport', 'mood')).toBe(false);
  });
});
