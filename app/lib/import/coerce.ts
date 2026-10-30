/**
 * 值归一化 —— 把 CSV 里的字符串转成域 schema 要求的类型。
 *
 * 依据策略里的 shape / enumValues，所以字段定义改了这里自动跟着变，
 * 不用维护第二份类型映射。
 */

import { policyOf } from '@/lib/sensitivity/policy';
import type { FieldPolicy } from '@/lib/sensitivity/types';
import type { Domain } from '@/lib/domain/types';

export type CoerceOutcome =
  | { ok: true; value: unknown }
  | { ok: false; reason: string }
  | { ok: 'skip' };

/** 按字段策略归一一个原始值 */
export function coerceByField(
  raw: unknown,
  field: FieldPolicy,
): CoerceOutcome {
  if (raw === undefined || raw === null) return { ok: 'skip' };
  const text = typeof raw === 'string' ? raw.trim() : raw;
  if (typeof text === 'string' && text === '') return { ok: 'skip' };

  switch (field.shape) {
    case 'number':
    case 'money': {
      const n = toNumber(text);
      return n === null
        ? { ok: false, reason: `不是数字：${String(text).slice(0, 20)}` }
        : { ok: true, value: n };
    }

    case 'boolean': {
      const b = toBoolean(text);
      return b === null
        ? { ok: false, reason: `不是布尔值：${String(text).slice(0, 20)}` }
        : { ok: true, value: b };
    }

    case 'date': {
      const d = toDateString(text);
      return d === null
        ? { ok: false, reason: `不是日期：${String(text).slice(0, 20)}` }
        : { ok: true, value: d };
    }

    case 'enum': {
      const matched = matchEnum(text, field.enumValues);
      return matched === null
        ? { ok: false, reason: `不在可选值内：${String(text).slice(0, 20)}` }
        : { ok: true, value: matched };
    }

    case 'array': {
      // 逗号分隔的多值
      if (Array.isArray(text)) return { ok: true, value: text };
      const parts = String(text)
        .split(/[,;、|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      return parts.length > 0 ? { ok: true, value: parts } : { ok: 'skip' };
    }

    default:
      return { ok: true, value: typeof text === 'string' ? text : String(text) };
  }
}

/**
 * 按域策略归一整个字段集合。
 * 未声明的列直接忽略 —— 它们本来也不会被外发（fail closed）。
 */
export function coerceFields(
  domain: Domain,
  raw: Record<string, unknown>,
): { fields: Record<string, unknown>; issues: Array<{ path: string; reason: string }> } {
  const policy = policyOf(domain);
  const fields: Record<string, unknown> = {};
  const issues: Array<{ path: string; reason: string }> = [];

  for (const field of policy.fields) {
    if (!(field.path in raw)) continue;
    const outcome = coerceByField(raw[field.path], field);
    if (outcome.ok === 'skip') continue;
    if (outcome.ok === false) {
      issues.push({ path: field.path, reason: outcome.reason });
      continue;
    }
    fields[field.path] = outcome.value;
  }

  return { fields, issues };
}

/* ------------------------------------------------------------------ */

export function toNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;

  // 去掉单位与千分位：'5 km' / '1,234.5' / '¥200'
  const cleaned = raw.replace(/[^\d.\-+]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '+') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function toBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw !== 'string') return null;

  const s = raw.trim().toLowerCase();
  if (['true', '1', 'yes', 'y', '是', '对', '有', '完成'].includes(s)) return true;
  if (['false', '0', 'no', 'n', '否', '不', '无', '未完成'].includes(s)) return false;
  return null;
}

/** 归一成 yyyy-MM-dd */
export function toDateString(raw: unknown): string | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : isoDate(raw);
  }
  if (typeof raw !== 'string') return null;

  const s = raw.trim().replace(/^(\d{4})[./年](\d{1,2})[./月](\d{1,2})日?/, '$1-$2-$3');
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return isoDate(d);
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 枚举匹配：大小写不敏感，并支持中文别名 */
export function matchEnum(raw: unknown, allowed?: string[]): string | null {
  if (!allowed || allowed.length === 0) {
    return typeof raw === 'string' ? raw.trim() : null;
  }
  const s = String(raw).trim().toLowerCase();
  const byExact = allowed.find((a) => a.toLowerCase() === s);
  if (byExact) return byExact;

  // 别名映射到**规范代码**而不是显示名 —— 否则中文别名永远匹配不上
  const alias: Record<string, string> = {
    跑步: 'run', 跑: 'run', running: 'run', jog: 'run', jogging: 'run',
    力量训练: 'lift', 举铁: 'lift', 撸铁: 'lift', 力量: 'lift',
    lifting: 'lift', strength: 'lift', gym: 'lift',
    游泳: 'swim', swimming: 'swim',
    骑行: 'cycle', 骑车: 'cycle', cycling: 'cycle', bike: 'cycle', biking: 'cycle',
    步行: 'walk', 走路: 'walk', 散步: 'walk', walking: 'walk',
    其他: 'other', 其它: 'other',
    // reading status
    在读: 'reading', 阅读中: 'reading',
    读完: 'finished', 已读: 'finished', 完成: 'finished',
    弃读: 'abandoned', 放弃: 'abandoned',
    想读: 'want', 待读: 'want',
    // finance type
    收入: 'income', 支出: 'expense', 投资: 'invest',
  };
  const mapped = alias[String(raw).trim()] ?? alias[s];
  if (mapped) {
    const hit = allowed.find((a) => a.toLowerCase() === mapped);
    if (hit) return hit;
  }
  return null;
}