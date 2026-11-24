/**
 * 解析信封与各域 fields schema —— LLM 抽取的输出契约。
 *
 * 契约层模块。导入器的输出也必须符合这里的 schema（§29.1）：
 * 导入 = 确定性的解析，LLM 解析 = 推断的解析，二者共用同一套校验。
 *
 * 依据：《人类成长助手-需求与方案.md》§16 解析管线数据契约
 */

import type { JSONSchema } from '@/lib/providers/types';
import type {
  Domain,
  EntityType,
  ParseIntent,
} from '@/lib/domain/types';
import { DOMAIN_KINDS } from '@/lib/domain/types';
import { kindLabel } from '@/lib/domain/kind-labels';

/* ------------------------------------------------------------------ */
/* 枚举                                                                 */
/* ------------------------------------------------------------------ */

/** 情绪等 1–5 量表 */
export const SCALE_1_5: JSONSchema = {
  type: 'integer',
  minimum: 1,
  maximum: 5,
};

export const DATE: JSONSchema = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
};

export const DATE_TIME: JSONSchema = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})$',
};

/* ------------------------------------------------------------------ */
/* 解析信封                                                             */
/* ------------------------------------------------------------------ */

export interface EnvelopeEntity {
  type: EntityType;
  name: string;
  /** 已存在的实体则给出 ID，缺失表示新建 */
  id?: string;
  attrs?: Record<string, unknown>;
}

export interface EnvelopeRecord {
  /**
   * 这一条属于哪个域。
   *
   * 一句话里可能有好几件事 ——「今天练了肩，读了《原则》，学了 agent 技能」
   * 是运动 + 阅读 + 学习三条。信封级的 `domain` 只是「主要那个」，
   * 每条记录可以各自不同；不填就沿用信封级的。
   */
  domain?: Domain;
  kind: string;
  /** ISO 8601，带时区偏移 */
  occurredAt: string;
  title?: string;
  /** 域特有字段，必须符合该域的 fields schema */
  fields: Record<string, unknown>;
  entities?: EnvelopeEntity[];
  /** 0–1，模型自己的置信度 */
  confidence: number;
  /** 需要人工确认 */
  needsReview?: boolean;
  /** 为什么需要确认 */
  reason?: string | null;
}

export interface Clarification {
  /** 指向信封内的字段路径，如 'records[0].fields.durationMin' */
  field: string;
  question: string;
  candidates?: string[];
}

export interface ParseEnvelope {
  intent: ParseIntent;
  domain: Domain | 'unknown';
  confidence: number;
  records: EnvelopeRecord[];
  clarifications: Clarification[];
  followUps?: string[];
}

/** 统一信封的 JSON Schema —— 传给 LLM 做 tool use / json_schema 的约束 */
export const ENVELOPE_SCHEMA: JSONSchema = {
  type: 'object',
  required: ['intent', 'domain', 'confidence', 'records'],
  additionalProperties: false,
  properties: {
    intent: {
      type: 'string',
      enum: ['record', 'query', 'plan', 'meta'],
      description:
        'record=记录数据；query=用户提问；plan=描述目标或计划；meta=元信息或闲聊',
    },
    domain: {
      type: 'string',
      enum: [
        'state',
        'body',
        'sport',
        'stage',
        'skill',
        'geo',
        'reading',
        'finance',
        'social',
        'goal',
        'work',
        'trend',
        'unknown',
      ],
    },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    records: {
      type: 'array',
      items: {
        type: 'object',
        required: ['kind', 'occurredAt', 'fields', 'confidence'],
        additionalProperties: false,
        properties: {
          domain: {
            type: 'string',
            enum: [
              'state',
              'body',
              'sport',
              'stage',
              'skill',
              'geo',
              'reading',
              'finance',
              'social',
              'goal',
              'work',
              'trend',
            ],
            description:
              '这一条属于哪个域。一句话里有好几件事时要逐条填对；只有一件事时可以省略。',
          },
          kind: { type: 'string', description: '域内的具体类型' },
          occurredAt: DATE_TIME,
          title: { type: 'string', maxLength: 120 },
          fields: {
            type: 'object',
            description:
              '域特有字段，必须严格符合该域的 fields schema；不要添加未声明的字段',
          },
          entities: {
            type: 'array',
            items: {
              type: 'object',
              required: ['type', 'name'],
              additionalProperties: false,
              properties: {
                type: {
                  type: 'string',
                  enum: [
                    'skill',
                    'book',
                    'person',
                    'place',
                    'project',
                    'company',
                    'school',
                  ],
                },
                name: { type: 'string', maxLength: 80 },
                id: { type: 'string' },
                attrs: { type: 'object' },
              },
            },
          },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          needsReview: { type: 'boolean' },
          reason: { type: ['string', 'null'], maxLength: 200 },
        },
      },
    },
    clarifications: {
      type: 'array',
      items: {
        type: 'object',
        required: ['field', 'question'],
        additionalProperties: false,
        properties: {
          field: { type: 'string' },
          question: { type: 'string', maxLength: 120 },
          candidates: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    followUps: { type: 'array', items: { type: 'string', maxLength: 200 } },
  },
};

/* ------------------------------------------------------------------ */
/* 各域 fields schema                                                   */
/* ------------------------------------------------------------------ */

/**
 * 每个域的 fields schema。
 * additionalProperties 一律为 false —— 未声明的字段会被校验拒绝，
 * 返回明确错误而不是被静默写入（§16.4）。
 */
export const DOMAIN_FIELD_SCHEMAS: Record<Domain, JSONSchema> = {
  state: {
    type: 'object',
    additionalProperties: false,
    properties: {
      mood: SCALE_1_5,
      sleepHours: { type: 'number', minimum: 0, maximum: 24 },
      sleepQuality: SCALE_1_5,
      energy: SCALE_1_5,
      stress: SCALE_1_5,
      note: { type: 'string', maxLength: 2000 },
    },
  },

  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      weightKg: { type: 'number', minimum: 20, maximum: 400 },
      bodyFatPct: { type: 'number', minimum: 1, maximum: 70 },
      restingHr: { type: 'integer', minimum: 25, maximum: 220 },
      note: { type: 'string', maxLength: 2000 },
    },
  },

  sport: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sport: {
        type: 'string',
        enum: ['run', 'lift', 'swim', 'cycle', 'walk', 'other'],
      },
      durationMin: { type: 'number', minimum: 0, maximum: 1440 },
      distanceKm: { type: 'number', minimum: 0, maximum: 500 },
      sets: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            weightKg: { type: 'number', minimum: 0, maximum: 1000 },
            reps: { type: 'integer', minimum: 0, maximum: 1000 },
          },
        },
      },
      rpe: { type: 'number', minimum: 1, maximum: 10 },
      isPb: { type: 'boolean' },
      note: { type: 'string', maxLength: 2000 },
    },
  },

  stage: {
    type: 'object',
    additionalProperties: false,
    properties: {
      track: { type: 'string', enum: ['student', 'career'] },
      stageTitle: { type: 'string', maxLength: 120 },
      role: { type: 'string', maxLength: 80 },
      org: { type: 'string', maxLength: 120 },
      startDate: DATE,
      endDate: DATE,
      isCurrent: { type: 'boolean' },
      level: { type: 'number', description: '职级 / GPA 等阶段内的水平值' },
      detail: { type: 'string', maxLength: 2000 },
    },
  },

  skill: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: {
      name: { type: 'string', maxLength: 80 },
      category: { type: 'string', enum: ['hard', 'soft', 'domain'] },
      level: SCALE_1_5,
      source: { type: 'string', enum: ['learn', 'practice', 'use'] },
      evidence: { type: 'array', items: { type: 'string', maxLength: 200 } },
      // ── 学习记录用（设计稿的「学习」视图）──
      /** 主题路径，如「技术 > 后端 > Rust」 */
      topicPath: { type: 'string', maxLength: 200 },
      durationMin: { type: 'number', minimum: 0, maximum: 1440 },
      /** 进度 0–100 */
      progress: { type: 'number', minimum: 0, maximum: 100 },
      note: { type: 'string', maxLength: 4000 },
    },
  },

  geo: {
    type: 'object',
    additionalProperties: false,
    required: ['place'],
    properties: {
      place: { type: 'string', maxLength: 80 },
      country: { type: 'string', maxLength: 60 },
      placeType: {
        type: 'string',
        enum: ['country', 'city', 'district', 'region', 'venue'],
      },
      purpose: {
        type: 'string',
        enum: ['live', 'work', 'study', 'travel', 'other'],
      },
      startDate: DATE,
      endDate: DATE,
      days: { type: 'number', minimum: 0 },
      // ── 城市相册用（设计稿的城市卡片）──
      /** 评分 1–5 */
      rating: { type: 'number', minimum: 1, maximum: 5 },
      /** 这趟花了多少钱 */
      cost: { type: 'number', minimum: 0 },
      /** 标签：小吃 / 古城 / 适合慢走 */
      tags: { type: 'array', items: { type: 'string', maxLength: 20 } },
      /** 推荐什么 */
      highlight: { type: 'string', maxLength: 300 },
      /** 避雷什么 */
      avoid: { type: 'string', maxLength: 300 },
      note: { type: 'string', maxLength: 2000 },
    },
  },

  reading: {
    type: 'object',
    additionalProperties: false,
    required: ['title'],
    properties: {
      title: { type: 'string', maxLength: 200 },
      author: { type: 'string', maxLength: 120 },
      rating: SCALE_1_5,
      pages: { type: 'integer', minimum: 0, maximum: 100000 },
      status: {
        type: 'string',
        enum: ['reading', 'finished', 'abandoned', 'want'],
      },
      topics: { type: 'array', items: { type: 'string', maxLength: 60 } },
      note: { type: 'string', maxLength: 4000 },
    },
  },

  finance: {
    type: 'object',
    additionalProperties: false,
    required: ['type', 'amount'],
    properties: {
      type: { type: 'string', enum: ['income', 'expense', 'invest'] },
      amount: { type: 'number' },
      currency: { type: 'string', enum: ['CNY', 'USD', 'EUR', 'JPY'] },
      category: { type: 'string', maxLength: 60 },
      account: { type: 'string', maxLength: 80 },
      note: { type: 'string', maxLength: 2000 },
    },
  },

  social: {
    type: 'object',
    additionalProperties: false,
    required: ['personName', 'activity'],
    properties: {
      personName: { type: 'string', maxLength: 80 },
      relation: { type: 'string', maxLength: 60 },
      activity: {
        type: 'string',
        enum: ['meet', 'call', 'event', 'conflict', 'milestone', 'review'],
      },
      durationMin: { type: 'number', minimum: 0 },
      detail: { type: 'string', maxLength: 2000 },
    },
  },

  goal: {
    type: 'object',
    additionalProperties: false,
    required: ['title'],
    properties: {
      title: { type: 'string', maxLength: 200 },
      goalType: { type: 'string', enum: ['goal', 'habit'] },
      target: { type: 'number' },
      unit: { type: 'string', maxLength: 30 },
      dueDate: DATE,
      cadence: {
        type: 'string',
        enum: ['daily', 'weekly', 'monthly', 'yearly', 'once'],
      },
      note: { type: 'string', maxLength: 2000 },
    },
  },

  work: {
    type: 'object',
    additionalProperties: false,
    required: ['title'],
    properties: {
      title: { type: 'string', maxLength: 200 },
      workType: {
        type: 'string',
        enum: ['article', 'code', 'talk', 'certificate', 'course', 'project'],
      },
      url: { type: 'string', maxLength: 500 },
      publishedAt: DATE,
      /** 是否公开可见 —— 内部未公开项目属于 S3 敏感 */
      visible: { type: 'boolean' },
      detail: { type: 'string', maxLength: 2000 },
    },
  },

  trend: {
    type: 'object',
    additionalProperties: false,
    required: ['title'],
    properties: {
      title: { type: 'string', maxLength: 200 },
      /** 社会趋势 / 个人处境 */
      scope: { type: 'string', enum: ['society', 'personal'] },
      /** 时间跨度 */
      horizon: { type: 'string', enum: ['near', 'mid', 'long'] },
      status: {
        type: 'string',
        enum: ['tracking', 'confirmed', 'dropped'],
      },
      /** 0–100 的把握度 */
      confidence: { type: 'number', minimum: 0, maximum: 100 },
      /** 这条趋势对「我」意味着什么 */
      implication: { type: 'string', maxLength: 1000 },
      detail: { type: 'string', maxLength: 4000 },
    },
  },
};

/**
 * 组装某域的完整抽取 schema：信封 + 该域的 fields schema。
 * 传给 LLM 做 tool use / json_schema 约束时使用（§16.2）。
 */
export function buildExtractionSchema(domain: Domain): JSONSchema {
  const fields = DOMAIN_FIELD_SCHEMAS[domain];
  return {
    ...ENVELOPE_SCHEMA,
    properties: {
      ...ENVELOPE_SCHEMA.properties,
      domain: { type: 'string', enum: [domain] },
      records: {
        type: 'array',
        items: {
          type: 'object',
          required: ['kind', 'occurredAt', 'fields', 'confidence'],
          additionalProperties: false,
          properties: {
            domain: { type: 'string', enum: [domain] },
            kind: { type: 'string' },
            occurredAt: DATE_TIME,
            title: { type: 'string', maxLength: 120 },
            fields,
            entities: {
              type: 'array',
              items: {
                type: 'object',
                required: ['type', 'name'],
                additionalProperties: false,
                properties: {
                  type: {
                    type: 'string',
                    enum: [
                      'skill',
                      'book',
                      'person',
                      'place',
                      'project',
                      'company',
                      'school',
                    ],
                  },
                  name: { type: 'string', maxLength: 80 },
                  id: { type: 'string' },
                  attrs: { type: 'object' },
                },
              },
            },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
            needsReview: { type: 'boolean' },
            reason: { type: ['string', 'null'], maxLength: 200 },
          },
        },
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* 字段速查（给提示词用）                                               */
/* ------------------------------------------------------------------ */

/**
 * 把各域的字段定义压成一段紧凑文字，塞进提示词。
 *
 * 为什么要在提示词里重复一遍 schema：不锁定板块时，信封 schema 里的 `fields`
 * 只是一个描述性的空对象 —— 模型看不到 `durationMin`、`amount` 这些真实字段名，
 * 只能凭感觉写 `duration`、`price`，然后被严格校验整条拒掉。
 *
 * 这段文字直接从 DOMAIN_FIELD_SCHEMAS 生成，不会和校验规则漂移。
 */
export function domainFieldReference(): string {
  const lines: string[] = [];

  for (const [domain, schema] of Object.entries(DOMAIN_FIELD_SCHEMAS)) {
    const props = (schema.properties ?? {}) as Record<string, JSONSchema>;
    const required = new Set(schema.required ?? []);
    const parts: string[] = [];

    for (const [name, spec] of Object.entries(props)) {
      const pieces: string[] = [];
      if (required.has(name)) pieces.push('必填');
      if (Array.isArray(spec.enum)) pieces.push(spec.enum.join('/'));
      if (spec.type === 'number' || spec.type === 'integer') pieces.push('数字');
      parts.push(pieces.length > 0 ? `${name}(${pieces.join('，')})` : name);
    }

    lines.push(`${domain}：${parts.join('、')}`);
  }

  return lines.join('\n');
}

/**
 * kind 速查 —— 从 DOMAIN_KINDS 生成。
 *
 * 之前这份词表是手写在提示词里的，和代码里的定义靠人工同步；
 * 一旦代码加了 kind 而提示词没改，模型写出来的就是库不认识的值。
 */
export function domainKindReference(): string {
  return (Object.keys(DOMAIN_KINDS) as Domain[])
    .map((d) => `${d}：${DOMAIN_KINDS[d].map((k) => `${k}（${kindLabel(k)}）`).join('、')}`)
    .join('\n');
}
