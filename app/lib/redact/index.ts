/**
 * 脱敏器主流程（§26）。
 *
 * 铁律：**全本地执行，绝不调用远程服务** —— 那本身就是泄露。
 *
 * 执行方式不是"边扫边替换"，而是**先收集所有片段、再统一替换**：
 * 这样后一步的规则不会扫到前一步刚插入的占位符，
 * 也不会因为替换导致偏移量错乱。
 */

import {
  ADDRESS_CN,
  CARD,
  EMAIL,
  ID15,
  ID18,
  MONEY,
  PHONE,
  isDigitBoundary,
  isValidCnId,
  luhnOk,
  moneyMagnitude,
} from './patterns';
import { detectNames } from './names';
import {
  PlaceholderMap,
  deriveSalt,
  type PlaceholderKind,
} from './placeholders';
import {
  TermMatcher,
  resolveOverlaps,
  type Span,
  type TermEntry,
} from './terms';
import { BUILTIN_TERMS } from './patterns';

/** 规则优先级 —— 数字小的先占位 */
const PRIORITY = {
  structured: 0, // 身份证 / 银行卡 / 手机 / 邮箱
  userTerm: 1, // 用户自定义词典
  address: 2, // 详细地址
  builtinTerm: 3, // 内置敏感词
  name: 4, // 中文专名
  money: 5, // 金额
  guard: 6, // AI 语义守卫
} as const;

export interface RedactOptions {
  /** 接入点 ID —— 决定用哪份占位符映射（分盐） */
  providerId: string;
  /** 已有的映射表；不传则按 providerId 新建 */
  map?: PlaceholderMap;
  /** 映射表密钥；默认按 providerId 派生 */
  salt?: string;
  /** 用户自定义词典（redact_term 表） */
  userTerms?: TermEntry[];
  /** AI 语义守卫的结果（仅 trusted 接入点可用，§22.4） */
  guardFindings?: Array<{ start: number; end: number; kind?: string }>;
}

export interface RedactResult {
  /** 脱敏后的文本 */
  text: string;
  /** 各类型命中数（不含量值） */
  counts: Record<string, number>;
  /** 命中的总片段数 */
  total: number;
  /** 命中的人名值 —— 用于判定"含他人姓名" */
  personValues: string[];
  /** 命中的人名片段数 */
  personCount: number;
}

/** 收集一个正则的所有匹配为片段 */
function collect(
  out: Span[],
  text: string,
  re: RegExp,
  priority: number,
  kind: PlaceholderKind,
  accept?: (value: string, start: number, end: number) => boolean,
): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const start = m.index;
    const end = start + m[0].length;
    if (accept && !accept(m[0], start, end)) continue;
    out.push({ start, end, priority, kind, value: m[0] });
  }
}

/**
 * 脱敏一段文本。
 */
export function redact(text: string, opts: RedactOptions): RedactResult {
  if (!text) {
    return { text, counts: {}, total: 0, personValues: [], personCount: 0 };
  }

  const map =
    opts.map ?? new PlaceholderMap(deriveSalt(opts.providerId, opts.salt));
  const spans: Span[] = [];

  /* ① 结构化标识符（最高优先级） */
  collect(spans, text, ID18, PRIORITY.structured, 'ID', (v) =>
    isValidCnId(v),
  );
  collect(spans, text, ID15, PRIORITY.structured, 'ID', () => false); // 无校验位，只识别不替换
  collect(spans, text, CARD, PRIORITY.structured, 'CARD', (v) => luhnOk(v));
  collect(spans, text, EMAIL, PRIORITY.structured, 'EMAIL');
  collect(spans, text, PHONE, PRIORITY.structured, 'PHONE', (v, s, e) =>
    isDigitBoundary(text, s, e),
  );

  /* ② 地址 */
  collect(spans, text, ADDRESS_CN, PRIORITY.address, 'ADDR');

  /* ③ 词典：用户自定义优先于内置 */
  const userTerms = opts.userTerms ?? [];
  const userMatcher = new TermMatcher(userTerms);
  for (const m of userMatcher.find(text)) {
    spans.push({
      start: m.start,
      end: m.end,
      priority: PRIORITY.userTerm,
      kind: kindForCategory(m.entry.category),
      value: text.slice(m.start, m.end),
      reversible: m.entry.reversible ?? true,
    });
  }

  const builtinMatcher = new TermMatcher(
    BUILTIN_TERMS.map((t) => ({ ...t, reversible: false })),
  );
  for (const m of builtinMatcher.find(text)) {
    spans.push({
      start: m.start,
      end: m.end,
      priority: PRIORITY.builtinTerm,
      kind: kindForCategory(m.entry.category),
      value: text.slice(m.start, m.end),
      reversible: false,
    });
  }

  /* ④ 中文专名 */
  for (const f of detectNames(text)) {
    spans.push({
      start: f.start,
      end: f.end,
      priority: PRIORITY.name,
      kind: kindForNameKind(f.kind),
      value: f.text,
    });
  }

  /* ⑤ 金额 */
  collect(spans, text, MONEY, PRIORITY.money, 'MONEY');

  /* ⑥ AI 语义守卫 */
  for (const g of opts.guardFindings ?? []) {
    if (g.start < 0 || g.end > text.length || g.end <= g.start) continue;
    spans.push({
      start: g.start,
      end: g.end,
      priority: PRIORITY.guard,
      kind: 'TERM',
      value: text.slice(g.start, g.end),
    });
  }

  /* 重叠消解后统一替换（从后往前，偏移量不变） */
  const kept = resolveOverlaps(spans);
  const counts: Record<string, number> = {};
  const personValues: string[] = [];

  let out = text;
  for (let i = kept.length - 1; i >= 0; i--) {
    const s = kept[i];
    const ph = placeholderFor(map, s);
    out = out.slice(0, s.start) + ph + out.slice(s.end);
    counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    if (s.kind === 'PERSON' || s.kind === 'USER') {
      if (!personValues.includes(s.value)) personValues.push(s.value);
    }
  }

  return {
    text: out,
    counts,
    total: kept.length,
    personValues,
    personCount: personValues.length,
  };
}

/** 金额占位符带上量级标签，保留分析价值 */
function placeholderFor(map: PlaceholderMap, span: Span): string {
  const ph = map.placeholder(span.kind, span.value, span.reversible ?? true);
  if (span.kind !== 'MONEY') return ph;
  const mag = moneyMagnitude(span.value);
  return mag ? `${ph}:${mag}` : ph;
}

function kindForCategory(cat: string): PlaceholderKind {
  switch (cat) {
    case 'person':
      return 'PERSON';
    case 'org':
      return 'ORG';
    case 'loc':
      return 'LOC';
    case 'secret':
      return 'TERM';
    default:
      return 'USER';
  }
}

function kindForNameKind(kind: string): PlaceholderKind {
  switch (kind) {
    case 'org':
      return 'ORG';
    case 'loc':
      return 'LOC';
    case 'position':
      return 'POS';
    default:
      return 'QUOTED';
  }
}

/* ------------------------------------------------------------------ */
/* 时间粗化                                                             */
/* ------------------------------------------------------------------ */

export type TimeGranularity = 'minute' | 'hour' | 'day';

/**
 * 时间粗化 —— 凌晨 3 点的记录时间会暴露作息（§24.2）。
 * 状态域用 hour，其他域用 day。
 */
export function coarseTime(
  input: Date | string,
  granularity: TimeGranularity,
): Date {
  const d = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  if (granularity === 'day') {
    d.setHours(0, 0, 0, 0);
  } else if (granularity === 'hour') {
    d.setMinutes(0, 0, 0);
  }
  return d;
}

export { PlaceholderMap, deriveSalt };
export type { TermEntry };
export * from './patterns';
export * from './names';
export * from './terms';
export * from './normalize';
