/**
 * 通用 CSV 导入器（§29.3 最后一行）。
 *
 * 用户提供列映射，我们负责：解析 → 归一 → 校验 → 产出 ImportedRecord。
 * 不调模型 —— 导入是确定性的，confidence 恒为 1。
 */

import {
  columnIndex,
  guessDateColumn,
  parseCsvTable,
  parseDateValue,
  type CsvTable,
} from './csv';
import { coerceFields } from './coerce';
import { bumpSkip, emptyResult, type Importer, type ImportResult } from './types';
import { DOMAIN_FIELD_SCHEMAS } from '@/lib/llm/schemas/envelope';
import { validate } from '@/lib/json/validate';
import { policyOf } from '@/lib/sensitivity/policy';
import type { Domain } from '@/lib/domain/types';

export interface ColumnMapping {
  domain: Domain;
  kind: string;
  /** 域字段路径 → CSV 列名 */
  fields: Record<string, string>;
  /** 时间列 */
  dateColumn: string;
  /** 标题列（可选；不填则用 payload 里的 title） */
  titleColumn?: string;
  /** 固定补充值，如 { sport: 'run' } */
  constants?: Record<string, unknown>;
  /** 幂等键所在列 */
  sourceRefColumn?: string;
}

export const genericCsvImporter: Importer = {
  id: 'generic-csv',
  name: '通用 CSV',
  baseLevel: 'S1',
  thirdPartyRisk: 'possible',
  note: '如果表格里有别人的姓名或内部项目名，导入后建议逐条复核敏感度',
};

/** 常见字段的列名别名 —— 用于自动推荐映射 */
const FIELD_ALIASES: Record<string, string[]> = {
  distanceKm: ['distance', 'distancekm', 'km', '公里', '距离'],
  durationMin: ['duration', 'durationmin', '时间', '时长', '分钟', 'min'],
  sport: ['sport', 'type', 'activity', '运动', '类型', '项目'],
  occurredAt: ['date', 'time', '日期', '时间', '开始时间'],
  mood: ['mood', '情绪', '心情'],
  sleepHours: ['sleep', 'sleephours', '睡眠', '睡眠时长'],
  sleepQuality: ['sleepquality', '睡眠质量'],
  energy: ['energy', '精力'],
  stress: ['stress', '压力'],
  title: ['title', 'name', '名称', '标题'],
  author: ['author', '作者'],
  rating: ['rating', 'score', '评分', '星级', '打分'],
  pages: ['pages', '页数'],
  amount: ['amount', '金额', 'price', '价格', 'value'],
  category: ['category', 'category', '分类', '类别'],
  place: ['place', 'city', '城市', '地点', '位置'],
  personName: ['person', '联系人', '姓名', '对方'],
  note: ['note', 'remark', '备注', '说明'],
  detail: ['detail', 'description', '描述', '详情'],
};

/**
 * 根据表头自动推荐映射。
 * 只做推荐 —— 用户可以在预览页改，不替他做决定。
 */
export function suggestMapping(table: CsvTable, domain: Domain): ColumnMapping {
  const policy = policyOf(domain);
  const fields: Record<string, string> = {};

  for (const f of policy.fields) {
    if (f.path === 'note') continue; // 备注单独处理，避免自动映射到不相关的列
    const aliases = FIELD_ALIASES[f.path] ?? [];
    const column =
      findColumn(table.header, [f.path, ...aliases]) ??
      findColumn(table.header, [fieldLabel(f.path)]);
    if (column) fields[f.path] = column;
  }

  const dateColumn =
    guessDateColumn(table) ??
    fields.occurredAt ??
    table.header[0] ??
    '';
  delete fields.occurredAt;

  return {
    domain,
    kind: defaultKind(domain),
    fields,
    dateColumn,
    titleColumn: fields.title,
    sourceRefColumn: findColumn(table.header, ['id', 'source_id', '来源id']),
  };
}

function findColumn(header: string[], candidates: string[]): string | undefined {
  const lowered = header.map((h) => h.toLowerCase().replace(/[\s_\-]/g, ''));
  for (const c of candidates) {
    const key = c.toLowerCase().replace(/[\s_\-]/g, '');
    const idx = lowered.indexOf(key);
    if (idx >= 0) return header[idx];
  }
  // 退一步：包含匹配
  for (const c of candidates) {
    const key = c.toLowerCase().replace(/[\s_\-]/g, '');
    if (key.length < 2) continue;
    const idx = lowered.findIndex((h) => h.includes(key));
    if (idx >= 0) return header[idx];
  }
  return undefined;
}

function fieldLabel(path: string): string {
  const labels: Record<string, string> = {
    mood: '情绪',
    sleepHours: '睡眠',
    energy: '精力',
    distanceKm: '距离',
    durationMin: '时长',
    amount: '金额',
  };
  return labels[path] ?? path;
}

function defaultKind(domain: Domain): string {
  const kinds: Record<Domain, string> = {
    state: 'mood',
    body: 'weight',
    sport: 'other',
    stage: 'stage',
    skill: 'skill_level',
    geo: 'visit',
    reading: 'book_read',
    finance: 'expense',
    social: 'meet',
    goal: 'goal',
    work: 'project',
    trend: 'observation',
  };
  return kinds[domain];
}

/* ------------------------------------------------------------------ */

export interface GenericCsvInput {
  text: string;
  mapping: ColumnMapping;
  /** 最多保留多少条警告（避免上万行全报一遍） */
  maxWarnings?: number;
}

export function parseGenericCsv(input: GenericCsvInput): ImportResult {
  const result = emptyResult();
  const table = parseCsvTable(input.text);
  const maxWarnings = input.maxWarnings ?? 50;

  if (table.header.length === 0) {
    result.warnings.push({ reason: '文件是空的或没有表头' });
    return result;
  }

  const { mapping } = input;
  const dateIdx = columnIndex(table.header, mapping.dateColumn);
  const titleIdx = mapping.titleColumn
    ? columnIndex(table.header, mapping.titleColumn)
    : -1;
  const refIdx = mapping.sourceRefColumn
    ? columnIndex(table.header, mapping.sourceRefColumn)
    : -1;

  if (!mapping.dateColumn || dateIdx < 0) {
    result.warnings.push({ reason: '没有指定日期列，无法导入' });
    return result;
  }

  const fieldIdx = new Map<string, number>();
  for (const [path, column] of Object.entries(mapping.fields)) {
    const idx = columnIndex(table.header, column);
    if (idx >= 0) fieldIdx.set(path, idx);
  }

  const schema = DOMAIN_FIELD_SCHEMAS[mapping.domain];

  table.rows.forEach((row, i) => {
    const lineNo = i + 2; // 表头占 1 行
    result.stats.total += 1;

    const rawDate = row[dateIdx];
    const occurredAt = parseDateValue(rawDate);
    if (!occurredAt) {
      bumpSkip(result.stats, '缺少或无法识别日期');
      if (result.warnings.length < maxWarnings) {
        result.warnings.push({ row: lineNo, reason: `日期无法识别：${rawDate || '(空)'}` });
      }
      return;
    }

    const raw: Record<string, unknown> = { ...(mapping.constants ?? {}) };
    for (const [path, idx] of fieldIdx) {
      const v = row[idx];
      if (v !== undefined && v !== '') raw[path] = v;
    }

    const { fields, issues } = coerceFields(mapping.domain, raw);
    if (issues.length > 0) {
      bumpSkip(result.stats, '字段值不合法');
      if (result.warnings.length < maxWarnings) {
        result.warnings.push({
          row: lineNo,
          reason: issues.map((x) => `${x.path}: ${x.reason}`).join('；'),
        });
      }
      return;
    }

    const checked = validate(fields, schema);
    if (!checked.ok) {
      bumpSkip(result.stats, '字段组合不完整');
      if (result.warnings.length < maxWarnings) {
        result.warnings.push({
          row: lineNo,
          reason: checked.errors.slice(0, 2).join('；'),
        });
      }
      return;
    }

    const title =
      titleIdx >= 0 && row[titleIdx]
        ? row[titleIdx]
        : typeof fields.title === 'string'
          ? fields.title
          : null;

    result.records.push({
      domain: mapping.domain,
      kind: mapping.kind,
      occurredAt: occurredAt.toISOString(),
      title,
      fields,
      sourceRef: refIdx >= 0 && row[refIdx] ? row[refIdx] : null,
    });
    result.stats.imported += 1;
  });

  return result;
}