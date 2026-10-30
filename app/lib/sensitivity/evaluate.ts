/**
 * 敏感度评估器（T14）。
 *
 * 回答两个问题：
 *   这条记录有多敏感（level）？
 *   这条记录能怎么发出去（sendMode）？
 *
 * 依据：《人类成长助手-需求与方案.md》§24.2–§24.6、§25.4
 */

import { collectValues, getPath } from '@/lib/domain/path';
import { policyOf } from './policy';
import {
  bumpLevel,
  maxLevel,
  worstMode,
  type Level,
  type SendMode,
  type SensitivityVerdict,
} from './types';
import type { Domain } from '@/lib/domain/types';
import type { TrustTier } from '@/lib/providers/types';

/* ------------------------------------------------------------------ */
/* 规则常量                                                             */
/* ------------------------------------------------------------------ */

/**
 * 信任等级决定"最松能发到什么程度"（§22.6）。
 * 更严的当然允许 —— 这里是最松的上限。
 */
export const TIER_CEILING: Record<TrustTier, SendMode> = {
  trusted: 'masked',   // 可以发脱敏后的文本
  semi: 'numbers',     // 只发数值，文本一律不发
  untrusted: 'numbers',
};

/** 名称类脱敏规则 = 强准标识符；其余（职位等）= 弱 */
const STRONG_REDACT = new Set(['person', 'org', 'loc']);

/* ------------------------------------------------------------------ */
/* 输入输出                                                             */
/* ------------------------------------------------------------------ */

export interface RecordSource {
  type: 'manual' | 'paste' | 'import' | 'voice' | 'ai';
  /** 导入源声明的基线敏感度（§24.6）—— 导入内容不得低于此级别 */
  baseLevel?: Level;
  importerId?: string;
}

export interface EvaluateInput {
  domain: Domain;
  payload: Record<string, unknown>;
  note?: string | null;
  source: RecordSource;
  /** 当前接入点的信任等级 —— 决定发送方式的上限 */
  providerTier: TrustTier;
  /** 脱敏器的发现（可选） */
  redact?: { counts: Record<string, number>; personCount: number };
  /** 用户把这条标为"永远不外发" */
  isPrivate?: boolean;
  /** "含他人姓名的记录一律不发"（默认开，§22.9） */
  thirdPartyNamePolicy?: 'none' | 'keep';
  /** "所有心理状态记录一律聚合"（默认开，§24.9） */
  aggregatePsychState?: boolean;
}

export interface EvaluationResult extends SensitivityVerdict {
  /** 因未声明而被排除在外发之外的字段路径（§25.5） */
  excludedFields: string[];
  /** 准标识符命中情况 */
  quasi: { strong: number; weak: number };
  /** 是否含自由文本 */
  hasFreeText: boolean;
}

/* ------------------------------------------------------------------ */
/* 主评估                                                               */
/* ------------------------------------------------------------------ */

export function evaluate(input: EvaluateInput): EvaluationResult {
  const policy = policyOf(input.domain);
  const reasons: string[] = [];

  let level: Level = policy.baseLevel;
  let hasAggregateField = false;
  let hasFreeText = false;

  /* ① 已声明字段：取最高级别 */
  for (const f of policy.fields) {
    const values = collectValues(input.payload, f.path);
    if (values.length === 0) continue;

    // 自由文本搭载位：级别运行时判定，不继承宿主
    if (f.freeTextCarrier) {
      hasFreeText = true;
      continue;
    }
    if (f.level !== 'V') level = maxLevel(level, f.level);
    if (f.sendMode === 'aggregate') hasAggregateField = true;
  }

  // 备注也可能落在 note 字段上
  if (input.note && input.note.trim().length > 0) hasFreeText = true;

  /* ② 未声明字段 —— fail closed：排除出外发，但保留在本地（§25.5） */
  const excludedFields: string[] = [];
  for (const key of Object.keys(input.payload)) {
    if (!policy.fields.some((f) => f.path === key)) {
      excludedFields.push(key);
    }
  }
  if (excludedFields.length > 0) {
    reasons.push(`undeclared:${excludedFields.join(',')}`);
  }

  /* ③ 自由文本独立判定（§24.4） */
  if (hasFreeText) {
    const counts = input.redact?.counts ?? {};
    // 文本里出现了证件/银行卡 → 最高档
    if ((counts.ID ?? 0) > 0 || (counts.CARD ?? 0) > 0) {
      level = maxLevel(level, 'S4');
      reasons.push('freeText:structuredId');
    } else if ((counts.PERSON ?? 0) > 0 || (counts.ORG ?? 0) > 0) {
      level = maxLevel(level, 'S3');
      reasons.push('freeText:identity');
    } else if ((counts.TERM ?? 0) > 0) {
      level = maxLevel(level, 'S3');
      reasons.push('freeText:sensitiveTerm');
    } else {
      // 判不出但有文本 → 保守按 S2 处理
      level = maxLevel(level, 'S2');
      reasons.push('freeText:unclassified');
    }
  }

  /* ④ 准标识符组合（§24.3） */
  const quasi = countQuasiIdentifiers(input.domain, input.payload);
  const strongHit = quasi.strong >= 2 || (quasi.strong >= 1 && quasi.weak >= 1);
  if (strongHit) {
    level = bumpLevel(level);
    reasons.push(`quasi×${quasi.strong}`);
  }

  /* ⑤ 第三方姓名（§22.2 的硬性下限） */
  const personCount = input.redact?.personCount ?? 0;
  const policyNone = (input.thirdPartyNamePolicy ?? 'none') === 'none';
  let containsThirdPartyName = false;
  if (personCount > 0) {
    containsThirdPartyName = true;
    level = bumpLevel(level);
    reasons.push('thirdPartyName');
  }

  /* ⑤b 域内条件升级 —— 同字段不同取值敏感度不同（如私有仓库项目名） */
  for (const esc of policy.escalations ?? []) {
    const actual = getPath(input.payload, esc.when.path);
    if (actual === esc.when.equals) {
      level = maxLevel(level, esc.to);
      reasons.push(`escalate:${esc.reason}`);
    }
  }

  /* ⑥ 导入源基线：导入内容不得低于该基线（§24.6） */
  if (input.source.baseLevel) {
    level = maxLevel(level, input.source.baseLevel);
    reasons.push(`source:${input.source.importerId ?? input.source.type}`);
  }

  /* ⑦ 外发档位 */
  let sendMode: SendMode = TIER_CEILING[input.providerTier];

  // 该域有聚合类指标且本次记录带了 → 整条走聚合
  if (hasAggregateField) {
    sendMode = worstMode(sendMode, 'aggregate');
    reasons.push('aggregateRequired');
  }

  // 用户开关：所有心理状态记录一律聚合
  if (input.aggregatePsychState && input.domain === 'state') {
    sendMode = worstMode(sendMode, 'aggregate');
  }

  // 硬性下限：含他人姓名 / 标为私密 → 一律不发
  if (containsThirdPartyName && policyNone) {
    sendMode = 'none';
  }
  if (input.isPrivate) {
    sendMode = 'none';
    reasons.push('private');
  }

  return {
    level,
    sendMode,
    reasons,
    excludedFields,
    quasi,
    hasFreeText,
  };
}

/* ------------------------------------------------------------------ */
/* 准标识符计数                                                         */
/* ------------------------------------------------------------------ */

/**
 * 统计一条记录里的准标识符。
 *
 * 名称类（人名/机构/地名）算强，职位与日期算弱。
 * 升级的判据：**两个名称**，或 **一个名称 + 一个弱标识符**。
 * 单独一个公司名不足以定位到人；"某公司 + 2023-06-15" 就够了。
 */
export function countQuasiIdentifiers(
  domain: Domain,
  payload: Record<string, unknown>,
): { strong: number; weak: number } {
  const policy = policyOf(domain);
  let strong = 0;
  let weak = 0;

  for (const path of policy.quasiIdentifiers) {
    const field = policy.fields.find((f) => f.path === path);
    if (!field) continue;
    const values = collectValues(payload, path);
    if (values.length === 0) continue;
    if (field.redact && STRONG_REDACT.has(field.redact)) strong += 1;
    else weak += 1;
  }

  // 具体日期本身是弱准标识符（单独不足以定位，组合起来才行）
  if (payload.occurredAt !== undefined) weak += 1;

  return { strong, weak };
}
