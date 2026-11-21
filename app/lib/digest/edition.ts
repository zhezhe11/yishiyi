/**
 * 日报版面 —— 双层共用的数据结构。
 *
 * 与应用内「快报」和技能产出的「完整日报」共用同一份结构：
 * 快报填得少（没有核验与分析），技能填得全。界面不需要知道是哪一层产出的。
 *
 * 解析要**容错**：情报站（参照项目）的历史版面字段略有出入，
 * 用户手改过的 JSON 也可能缺字段 —— 能读就读，读不了才报错。
 */

export type SourceLevel = 'A' | 'B' | 'C' | 'D';
export type Verdict = '已证实' | '媒体单源' | '单源待证' | '存疑' | '未核验';
export type Priority = 'P0' | 'P1' | 'P2' | 'P3';

export interface EditionItem {
  id: string;
  title: string;
  /** 必须来自真实页面；空字符串表示这条没有链接 */
  url: string;
  source: string;
  /** 展示用，原样保留（可能是日期，也可能是时间范围） */
  time: string;
  level: SourceLevel;
  verdict: Verdict;
  confidence: string;
  priority: Priority;
  /** 相关度 / 影响 / 紧迫，1–5 */
  R: number;
  I: number;
  U: number;
  /** 说了什么（事实） */
  summary: string;
  /** 与你有关（推断） */
  impact: string;
}

export interface EditionColumn {
  title: string;
  items: EditionItem[];
}

export interface EditionAssessment {
  climate: string;
  fit: string;
  shortTerm: string;
  midTerm: string;
  actions: string[];
}

export interface EditionPrediction {
  domain: string;
  trend: string;
  confidence: string;
  evidence: string[];
  /** 看什么信号能验证 */
  watch: string;
  /** 什么情况说明判断错了 */
  falsify: string;
}

export interface EditionStats {
  raw: number;
  kept: number;
  verified: number;
  sources: number;
  note: string;
}

export interface Edition {
  /** YYYY-MM-DD */
  date: string;
  weekday: string;
  /** 「第 12 期」这种展示串 */
  issue: string;
  stats: EditionStats;
  headline: EditionItem | null;
  columns: EditionColumn[];
  assessment: EditionAssessment | null;
  predictions: EditionPrediction[];
  footer: string;
}

export type NormalizeResult =
  | { ok: true; edition: Edition }
  | { ok: false; error: string };

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 解析一份版面 JSON —— 容错优先，结构不对才报错 */
export function normalizeEdition(raw: unknown): NormalizeResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '不是一个对象' };
  }
  const o = raw as Record<string, unknown>;

  // 有的导出会把版面套在 edition / data 里
  const root =
    (o.edition as Record<string, unknown> | undefined) ??
    (o.data as Record<string, unknown> | undefined) ??
    o;

  const date = toDateKey(root.date);
  if (!date) return { ok: false, error: '缺少日期（date 字段，形如 2026-11-21）' };

  const columns = toColumns(root.columns);
  const headline = toItem(root.headline, 'headline', 0);

  if (columns.length === 0 && !headline) {
    return { ok: false, error: '既没有头条也没有栏目 —— 不像一份版面' };
  }

  const allItems = [...(headline ? [headline] : []), ...columns.flatMap((c) => c.items)];

  return {
    ok: true,
    edition: {
      date,
      weekday: str(root.weekday) || weekdayOf(date),
      issue: toIssue(root.issue),
      stats: toStats(root.stats, allItems),
      headline,
      columns,
      assessment: toAssessment(root.assessment),
      predictions: toPredictions(root.predictions),
      footer: str(root.footer) || str(root.footerNote),
    },
  };
}

/* ------------------------------------------------------------------ */

function toDateKey(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function weekdayOf(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()];
}

function toIssue(v: unknown): string {
  if (typeof v === 'number') return `第 ${String(v).padStart(3, '0')} 期`;
  if (typeof v === 'string' && v.trim()) {
    // 「第 001 期」原样，纯数字补格式
    return /^\d+$/.test(v.trim()) ? `第 ${v.trim().padStart(3, '0')} 期` : v.trim();
  }
  return '';
}

function toStats(v: unknown, items: EditionItem[]): EditionStats {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const sources = o.sources !== undefined
    ? num(o.sources)
    : new Set(items.map((i) => i.source).filter(Boolean)).size;

  return {
    raw: num(o.raw ?? o.rawCollected),
    kept: num(o.kept ?? o.total) || items.length,
    verified: num(o.verified) ||
      items.filter((i) => i.verdict === '已证实').length,
    sources,
    note: str(o.note),
  };
}

function toColumns(v: unknown): EditionColumn[] {
  if (!Array.isArray(v)) return [];
  const out: EditionColumn[] = [];
  v.forEach((col, ci) => {
    if (!col || typeof col !== 'object') return;
    const c = col as Record<string, unknown>;
    const title = str(c.title);
    if (!title) return;
    const rawItems = Array.isArray(c.items) ? c.items : [];
    const items = rawItems
      .map((it, i) => toItem(it, `c${ci}-${i}`, i))
      .filter((x): x is EditionItem => x !== null);
    if (items.length > 0) out.push({ title, items });
  });
  return out;
}

function toItem(v: unknown, idPrefix: string, index: number): EditionItem | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;

  const title = str(o.title);
  if (!title) return null;

  return {
    id: str(o.id) || `${idPrefix}-${index}`,
    title,
    url: str(o.url),
    source: str(o.source),
    time: str(o.time),
    level: toLevel(o.level),
    verdict: toVerdict(o.verdict),
    confidence: str(o.confidence),
    priority: toPriority(o.priority),
    R: clamp(o.R),
    I: clamp(o.I),
    U: clamp(o.U),
    summary: str(o.summary) || str(o.lead),
    impact: str(o.impact),
  };
}

function toLevel(v: unknown): SourceLevel {
  const s = str(v).toUpperCase();
  return s === 'A' || s === 'B' || s === 'C' || s === 'D' ? s : 'C';
}

const VERDICTS: readonly Verdict[] = ['已证实', '媒体单源', '单源待证', '存疑', '未核验'];

function toVerdict(v: unknown): Verdict {
  const s = str(v);
  return (VERDICTS as readonly string[]).includes(s) ? (s as Verdict) : '未核验';
}

function toPriority(v: unknown): Priority {
  const s = str(v).toUpperCase();
  return s === 'P0' || s === 'P1' || s === 'P2' || s === 'P3' ? s : 'P2';
}

function toAssessment(v: unknown): EditionAssessment | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: EditionAssessment = {
    climate: str(o.climate),
    fit: str(o.fit),
    shortTerm: str(o.shortTerm),
    midTerm: str(o.midTerm),
    actions: Array.isArray(o.actions) ? o.actions.map(str).filter(Boolean) : [],
  };
  const empty =
    !out.climate && !out.fit && !out.shortTerm && !out.midTerm && out.actions.length === 0;
  return empty ? null : out;
}

function toPredictions(v: unknown): EditionPrediction[] {
  if (!Array.isArray(v)) return [];
  const out: EditionPrediction[] = [];
  for (const one of v) {
    if (!one || typeof one !== 'object') continue;
    const o = one as Record<string, unknown>;
    const domain = str(o.domain);
    const trend = str(o.trend);
    if (!domain && !trend) continue;
    out.push({
      domain,
      trend,
      confidence: str(o.confidence),
      evidence: Array.isArray(o.evidence) ? o.evidence.map(str).filter(Boolean) : [],
      watch: str(o.watch),
      falsify: str(o.falsify),
    });
  }
  return out;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return 0;
}

function clamp(v: unknown): number {
  const n = num(v);
  if (n <= 0) return 0;
  return Math.min(5, Math.round(n));
}
