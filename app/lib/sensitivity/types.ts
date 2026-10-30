/**
 * 敏感度类型与域策略。
 *
 * 契约层模块，被 lib/llm/schemas/envelope.ts 引用。
 *
 * 依据：《人类成长助手-需求与方案.md》§24 分级、§25 规则写入 schema、§22.2 外发档位
 */

import type { Domain } from '@/lib/domain/types';

/** 敏感度分级。V = variable，由脱敏器在运行时判定（§24.4 自由文本搭载位） */
export type Level = 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'V';

export const LEVELS = ['S0', 'S1', 'S2', 'S3', 'S4'] as const;
export type ConcreteLevel = (typeof LEVELS)[number];

/**
 * 外发档位。
 *
 * 严格程度递增（数值越大越严）：
 *   masked   —— 外发文本，敏感片段已替换为占位符
 *   numbers  —— 只外发数值与分类标签，自由文本不发
 *   aggregate—— 只外发聚合统计，单条记录不可还原
 *   none     —— 完全不外发
 *
 * 注意 aggregate 比 numbers 更严：它连单条记录都不给，
 * 服务商在留存期内无法据此重建某人的逐条序列（§22.2）。
 */
export type SendMode = 'aggregate' | 'numbers' | 'masked' | 'none';

export const SEND_MODE_STRICTNESS: Record<SendMode, number> = {
  masked: 0,
  numbers: 1,
  aggregate: 2,
  none: 3,
};

/** 字段值域，用于校验与异常检测 */
export type FieldShape =
  | 'number'
  | 'enum'
  | 'string'
  | 'boolean'
  | 'date'
  | 'money'
  | 'array';

/** 脱敏规则标识 */
export type RedactRuleId =
  | 'freeText'      // 自由文本：独立判定，不继承宿主级别
  | 'coarseTime'    // 时间粗化（状态域按小时）
  | 'idCard'
  | 'phone'
  | 'card'
  | 'email'
  | 'address'
  | 'money'
  | 'person'
  | 'org'
  | 'loc'
  | 'position'
  | 'term'
  | 'userDict';

/** 单个字段的策略声明 */
export interface FieldPolicy {
  /** payload 内的路径，支持 'sets[].weightKg' */
  path: string;
  /** 敏感级别 */
  level: Level;
  /** 该字段允许的外发档位；记录最终取所有字段中最严者 */
  sendMode: SendMode;
  shape?: FieldShape;
  /** 归一化后写入 metric_value 的 key */
  metricKey?: string;
  /** 指标单位，写入 metric_value.unit */
  unit?: string;
  /** 单位取自 payload 的另一个字段（如 finance.amount 的单位取自 currency） */
  unitFrom?: string;
  /**
   * 动态指标键模板，如 'skill.{name}.level'。
   * {x} 取自同一 payload 的字段值，落库时替换（§14.6）。
   * 与 metricKey 二选一。
   */
  metricKeyTemplate?: string;
  /** 是否为自由文本搭载位 —— 其内容需独立判定敏感度 */
  freeTextCarrier?: boolean;
  /** 命中即计入准标识符计数（≥2 个则升级一级，§24.3） */
  quasiIdentifier?: boolean;
  /** 引用哪条脱敏规则 */
  redact?: RedactRuleId;
  /** 聚合模式下的分组键 */
  aggregateKey?: string;
  /** 枚举白名单（shape === 'enum' 时提供） */
  enumValues?: string[];
}

/** 一个域的完整策略 */
export interface DomainPolicy {
  domain: Domain;
  /** 该域记录的基础级别（字段的兜底） */
  baseLevel: Level;
  /** 未声明字段的默认处理 —— fail closed（§25.5） */
  unknownField: { level: Level; sendMode: SendMode };
  fields: FieldPolicy[];
  /** 该域可能出现的准标识符字段路径 */
  quasiIdentifiers: string[];
  /** 该域哪些 metricKey 走聚合 */
  aggregateMetrics: string[];
  /**
   * 条件升级：满足条件时整条记录提到该级别。
   * 用于"同一个字段在不同取值下敏感度不同"的情形 ——
   * 例如私有仓库的项目名属于内部未公开信息（§24.2）。
   */
  escalations?: Array<{
    when: { path: string; equals: unknown };
    to: Level;
    reason: string;
  }>;
}

/** 敏感度比较：V 按最坏情况（S4）计 */
export function levelRank(level: Level): number {
  return level === 'V' ? LEVELS.length : LEVELS.indexOf(level as ConcreteLevel);
}

/** 取更敏感的级别 */
export function maxLevel(a: Level, b: Level): Level {
  return levelRank(a) >= levelRank(b) ? a : b;
}

/** 升一级；S4 保持 S4，V 保持 V */
export function bumpLevel(level: Level): Level {
  if (level === 'V') return 'V';
  const next = LEVELS.indexOf(level as ConcreteLevel) + 1;
  return LEVELS[next] ?? 'S4';
}

/** 取更严的外发档位 */
export function worstMode(a: SendMode, b: SendMode): SendMode {
  return SEND_MODE_STRICTNESS[a] >= SEND_MODE_STRICTNESS[b] ? a : b;
}

/**
 * L0 界面的两态映射（§33.2 ②）。
 * 完整五级徽章属于 L1，L0 只区分"会不会外发"。
 */
export function toPublicState(sendMode: SendMode): 'external' | 'internal' {
  return sendMode === 'none' ? 'internal' : 'external';
}

/** 敏感度计算结果 */
export interface SensitivityVerdict {
  level: Level;
  sendMode: SendMode;
  /** 命中的规则名与计数，不含内容（§25.6） */
  reasons: string[];
}
