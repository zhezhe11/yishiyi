/**
 * 导入器的公共契约（§29.1、§29.2）。
 *
 * 关键复用：导入器的输出与解析信封走**同一条**校验 → 敏感度 → 落库管线。
 * 区别只有一个：导入器是确定性的（confidence 恒为 1），LLM 解析是推断的。
 */

import type { EntityType, Domain } from '@/lib/domain/types';
import type { Level } from '@/lib/sensitivity/types';
import type { EntityRel } from '@/lib/db/entities';

export interface ImportedRecord {
  domain: Domain;
  kind: string;
  /** ISO 8601 */
  occurredAt: string;
  title?: string | null;
  /** 必须符合该域的 fields schema */
  fields: Record<string, unknown>;
  /** 来源系统的稳定 ID —— 幂等与撤销的依据 */
  sourceRef?: string | null;
}

export interface ImportedEntity {
  type: EntityType;
  name: string;
  aliases?: string[];
  attrs?: Record<string, unknown>;
}

export interface ImportedLink {
  from: { type: EntityType; name: string };
  to: { type: EntityType; name: string };
  rel: EntityRel;
  weight?: number;
  occurredAt?: string | null;
}

export interface ImportWarning {
  /** 原始行号（从 1 开始）或来源标识 */
  row?: number;
  sourceRef?: string;
  reason: string;
}

export interface ImportStats {
  total: number;
  imported: number;
  skipped: number;
  skippedBy: Record<string, number>;
}

export interface ImportResult {
  records: ImportedRecord[];
  entities: ImportedEntity[];
  links: ImportedLink[];
  warnings: ImportWarning[];
  stats: ImportStats;
}

/**
 * 导入器身份。
 * baseLevel 是该来源的基线敏感度 —— 导入内容不得低于此级别（§24.6）。
 */
export interface Importer {
  readonly id: string;
  readonly name: string;
  readonly baseLevel: Level;
  readonly thirdPartyRisk: 'none' | 'possible' | 'likely';
  /** 该来源可能夹带的他人隐私说明（显示在导入预览页） */
  readonly note?: string;
}

/** 空结果 */
export function emptyResult(): ImportResult {
  return {
    records: [],
    entities: [],
    links: [],
    warnings: [],
    stats: { total: 0, imported: 0, skipped: 0, skippedBy: {} },
  };
}

/** 累加跳过原因 */
export function bumpSkip(
  stats: ImportStats,
  reason: string,
  n = 1,
): void {
  stats.skipped += n;
  stats.skippedBy[reason] = (stats.skippedBy[reason] ?? 0) + n;
}