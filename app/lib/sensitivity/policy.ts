/**
 * 十域敏感度策略 —— 字段级声明，规则的唯一事实源。
 *
 * 内置规则写在这里（可版本化、可 review、有类型检查）；
 * 用户自定义词典存 redact_term 表（§25.7）。
 *
 * 依据：《人类成长助手-需求与方案.md》§24.2 字段级映射表、§25.2/§25.3 声明结构
 */

import type { DomainPolicy } from './types';
import type { Domain } from '@/lib/domain/types';

/**
 * 未声明字段的兜底 —— fail closed。
 * 任何不在 fields 里的字段一律 S4 / 不外发（§25.5）。
 */
const UNKNOWN = { level: 'S4', sendMode: 'none' } as const;

/** 自由文本搭载位的统一声明 */
const freeText = {
  level: 'V',
  sendMode: 'masked',
  freeTextCarrier: true,
  redact: 'freeText',
} as const;

export const DOMAIN_POLICIES: Record<Domain, DomainPolicy> = {
  /* ── 状态：情绪/睡眠/精力 ───────────────────────────────── */
  state: {
    domain: 'state',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    // 心理状态走聚合：服务商在留存期内无法重建情绪日记（§22.2）
    aggregateMetrics: [
      'state.mood',
      'state.stress',
      'state.energy',
      'state.sleep_quality',
    ],
    fields: [
      { path: 'mood', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'state.mood', aggregateKey: 'state.mood' },
      { path: 'stress', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'state.stress', aggregateKey: 'state.stress' },
      { path: 'energy', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'state.energy', aggregateKey: 'state.energy' },
      { path: 'sleepHours', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'state.sleep_hours', unit: 'h' },
      { path: 'sleepQuality', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'state.sleep_quality', aggregateKey: 'state.sleep_quality' },
      // 状态域时间粗化到小时 —— 凌晨 3 点的记录时间会暴露作息（§24.2）
      { path: 'occurredAt', level: 'S1', sendMode: 'numbers', shape: 'date',
        redact: 'coarseTime' },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 身体：体重 / 体脂 / 静息心率（设计稿的「体重追踪」）──── */
  body: {
    domain: 'body',
    baseLevel: 'S2',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: ['body.weight', 'body.fat_pct', 'body.resting_hr'],
    fields: [
      { path: 'weightKg', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'body.weight', unit: 'kg' },
      { path: 'bodyFatPct', level: 'S2', sendMode: 'aggregate', shape: 'number',
        metricKey: 'body.fat_pct', unit: '%' },
      { path: 'restingHr', level: 'S1', sendMode: 'aggregate', shape: 'number',
        metricKey: 'body.resting_hr', unit: 'bpm' },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 运动：训练与大事件 ─────────────────────────────────── */
  sport: {
    domain: 'sport',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: [],
    fields: [
      { path: 'sport', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['run', 'lift', 'swim', 'cycle', 'walk', 'other'] },
      { path: 'durationMin', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'sport.duration_min', unit: 'min' },
      { path: 'distanceKm', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'sport.distance_km', unit: 'km' },
      { path: 'sets', level: 'S0', sendMode: 'numbers', shape: 'array' },
      { path: 'rpe', level: 'S1', sendMode: 'numbers', shape: 'number' },
      { path: 'isPb', level: 'S1', sendMode: 'numbers', shape: 'boolean' },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 成长轨迹：学业 / 职业双轨 ──────────────────────────── */
  stage: {
    domain: 'stage',
    baseLevel: 'S2',
    unknownField: UNKNOWN,
    // 阶段名 + 雇主 + 职位：三项准标识符，组合起来等同点名（§24.3）
    quasiIdentifiers: ['stageTitle', 'org', 'role'],
    aggregateMetrics: ['career.level', 'study.gpa', 'study.rank'],
    fields: [
      { path: 'track', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['student', 'career'] },
      { path: 'stageTitle', level: 'S3', sendMode: 'masked', shape: 'string',
        quasiIdentifier: true, redact: 'org' },
      { path: 'role', level: 'S3', sendMode: 'masked', shape: 'string',
        quasiIdentifier: true, redact: 'position' },
      { path: 'org', level: 'S3', sendMode: 'masked', shape: 'string',
        quasiIdentifier: true, redact: 'org' },
      { path: 'startDate', level: 'S1', sendMode: 'numbers', shape: 'date' },
      { path: 'endDate', level: 'S1', sendMode: 'numbers', shape: 'date' },
      { path: 'isCurrent', level: 'S1', sendMode: 'numbers', shape: 'boolean' },
      { path: 'level', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKeyTemplate: '{track}.level' },
      { path: 'detail', ...freeText },
    ],
  },

  /* ── 技能集 ───────────────────────────────────────────── */
  skill: {
    domain: 'skill',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: [],
    fields: [
      { path: 'name', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'category', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['hard', 'soft', 'domain'] },
      { path: 'level', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKeyTemplate: 'skill.{name}.level' },
      { path: 'source', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['learn', 'practice', 'use'] },
      { path: 'evidence', level: 'S1', sendMode: 'numbers', shape: 'array' },
      // 学习记录（设计稿「学习」视图）
      { path: 'topicPath', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'durationMin', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'skill.study_minutes', unit: 'min' },
      { path: 'progress', level: 'S1', sendMode: 'numbers', shape: 'number' },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 地理：到访与居住史 ───────────────────────────────── */
  geo: {
    domain: 'geo',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: ['place'],
    aggregateMetrics: [],
    fields: [
      { path: 'place', level: 'S1', sendMode: 'masked', shape: 'string',
        redact: 'loc', quasiIdentifier: true },
      { path: 'country', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'placeType', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['country', 'city', 'district', 'region', 'venue'] },
      { path: 'purpose', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['live', 'work', 'study', 'travel', 'other'] },
      { path: 'startDate', level: 'S1', sendMode: 'numbers', shape: 'date' },
      { path: 'endDate', level: 'S1', sendMode: 'numbers', shape: 'date' },
      { path: 'days', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKeyTemplate: 'geo.days_in_{place}', unit: 'd' },
      { path: 'rating', level: 'S1', sendMode: 'numbers', shape: 'number' },
      { path: 'cost', level: 'S3', sendMode: 'aggregate', shape: 'money',
        redact: 'money' },
      { path: 'tags', level: 'S1', sendMode: 'numbers', shape: 'array' },
      { path: 'highlight', ...freeText },
      { path: 'avoid', ...freeText },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 阅读 ─────────────────────────────────────────────── */
  reading: {
    domain: 'reading',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: ['reading.count', 'reading.pages'],
    fields: [
      { path: 'title', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'author', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'rating', level: 'S1', sendMode: 'numbers', shape: 'number' },
      { path: 'pages', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'reading.pages', unit: 'pages' },
      { path: 'status', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['reading', 'finished', 'abandoned', 'want'] },
      { path: 'topics', level: 'S1', sendMode: 'numbers', shape: 'array' },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 财务 ─────────────────────────────────────────────── */
  finance: {
    domain: 'finance',
    baseLevel: 'S3',
    unknownField: UNKNOWN,
    quasiIdentifiers: ['account'],
    aggregateMetrics: [
      'finance.income',
      'finance.expense',
      'finance.savings_rate',
    ],
    fields: [
      { path: 'type', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['income', 'expense', 'invest'] },
      // 具体金额 S3 → 走聚合，不外发单笔金额
      { path: 'amount', level: 'S3', sendMode: 'aggregate', shape: 'money',
        metricKey: 'finance.amount', redact: 'money', unitFrom: 'currency' },
      { path: 'currency', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['CNY', 'USD', 'EUR', 'JPY'] },
      { path: 'category', level: 'S2', sendMode: 'aggregate', shape: 'string' },
      { path: 'account', level: 'S3', sendMode: 'masked', shape: 'string',
        redact: 'org', quasiIdentifier: true },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 人际与关键事件 ───────────────────────────────────── */
  social: {
    domain: 'social',
    baseLevel: 'S3',
    unknownField: UNKNOWN,
    quasiIdentifiers: ['personName'],
    aggregateMetrics: ['social.meet_count'],
    fields: [
      { path: 'personName', level: 'S3', sendMode: 'masked', shape: 'string',
        redact: 'person', quasiIdentifier: true },
      { path: 'relation', level: 'S2', sendMode: 'aggregate', shape: 'string' },
      { path: 'activity', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['meet', 'call', 'event', 'conflict', 'milestone', 'review'] },
      { path: 'durationMin', level: 'S1', sendMode: 'numbers', shape: 'number' },
      { path: 'detail', ...freeText },
    ],
  },

  /* ── 目标与习惯 ───────────────────────────────────────── */
  goal: {
    domain: 'goal',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: [],
    fields: [
      // 目标内容可能敏感（"减肥""考公""追某人"）→ 脱敏
      { path: 'title', level: 'S2', sendMode: 'masked', shape: 'string' },
      { path: 'goalType', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['goal', 'habit'] },
      { path: 'target', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKeyTemplate: 'habit.{title}' },
      { path: 'unit', level: 'S1', sendMode: 'numbers', shape: 'string' },
      { path: 'dueDate', level: 'S1', sendMode: 'numbers', shape: 'date' },
      { path: 'cadence', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['daily', 'weekly', 'monthly', 'yearly', 'once'] },
      { path: 'note', ...freeText },
    ],
  },

  /* ── 作品与输出 ───────────────────────────────────────── */
  work: {
    domain: 'work',
    baseLevel: 'S1',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: ['work.count'],
    // 私有仓库 = 内部未公开项目，项目名本身可能含客户名或内部系统名
    escalations: [
      { when: { path: 'visible', equals: false }, to: 'S3', reason: 'privateProject' },
    ],
    fields: [
      { path: 'title', level: 'S0', sendMode: 'numbers', shape: 'string' },
      { path: 'workType', level: 'S1', sendMode: 'numbers', shape: 'enum',
        enumValues: ['article', 'code', 'talk', 'certificate', 'course', 'project'] },
      { path: 'url', level: 'S1', sendMode: 'numbers', shape: 'string' },
      { path: 'publishedAt', level: 'S1', sendMode: 'numbers', shape: 'date' },
      // visible=false 表示内部未公开项目 —— 风险在 detail 里，由自由文本判定
      { path: 'visible', level: 'S0', sendMode: 'numbers', shape: 'boolean' },
      { path: 'detail', ...freeText },
    ],
  },

  /* ── 未来趋势（设计稿「未来趋势」视图）───────────────────── */
  trend: {
    domain: 'trend',
    baseLevel: 'S2',
    unknownField: UNKNOWN,
    quasiIdentifiers: [],
    aggregateMetrics: [],
    fields: [
      // 趋势标题常常就是对「我」的判断（"AI 应用层成为新入口"），按私密处理
      { path: 'title', level: 'S2', sendMode: 'masked', shape: 'string' },
      { path: 'scope', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['society', 'personal'] },
      { path: 'horizon', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['near', 'mid', 'long'] },
      { path: 'status', level: 'S0', sendMode: 'numbers', shape: 'enum',
        enumValues: ['tracking', 'confirmed', 'dropped'] },
      { path: 'confidence', level: 'S1', sendMode: 'numbers', shape: 'number',
        metricKey: 'trend.confidence', unit: '%' },
      { path: 'implication', ...freeText },
      { path: 'detail', ...freeText },
    ],
  },
};

/**
 * 认不出的域时的兜底策略。
 *
 * 库里的数据不一定都干净：导入包、旧版本、模型臆造的板块名都可能留下
 * 非法 domain。评估一旦拿到 undefined 策略就整条崩溃，而这里崩掉的是
 * 「整段对话」—— 按最保守处理（全部按敏感、不外发）比抛异常合理。
 */
const UNKNOWN_DOMAIN_POLICY: DomainPolicy = {
  domain: 'state',
  baseLevel: 'S4',
  unknownField: { level: 'S4', sendMode: 'none' },
  quasiIdentifiers: [],
  aggregateMetrics: [],
  fields: [],
};

/** 取某域的策略 */
export function policyOf(domain: Domain): DomainPolicy {
  return DOMAIN_POLICIES[domain] ?? UNKNOWN_DOMAIN_POLICY;
}

/**
 * 找出 payload 中未在策略里声明的字段。
 * 未声明字段一律按 S4 / 不外发处理（§25.5）。
 */
export function undeclaredFields(
  domain: Domain,
  payload: Record<string, unknown>,
): string[] {
  const known = new Set(DOMAIN_POLICIES[domain].fields.map((f) => f.path));
  return Object.keys(payload).filter((k) => !known.has(k));
}

/**
 * 策略版本号。
 * 落库时随记录一起保存（record.sensitivity_policy_version），
 * 规则升级后不自动改写历史记录，需用户显式触发重新评估（§25.1）。
 */
export const POLICY_VERSION = '1.0.0';
