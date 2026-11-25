/**
 * 字段值的确定性归一化。
 *
 * 模型经常把「半小时」「五公里」「七个小时」「1.2万」原样写进数字字段，
 * 严格校验会整条拒掉。这些换算不需要再问一次模型 —— 本地算得比它准。
 *
 * 只处理「值 → 数字」，不猜语义：拿不准就原样返回，交给校验去拒。
 */

import { kindLabel } from '@/lib/domain/kind-labels';

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

const CN_CHARS = '零〇一二两三四五六七八九十百千';

/** 中文数字或阿拉伯数字 → number；认不出返回 null */
export function cnToNumber(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);

  // 三点五 / 十二点五
  const dec = s.match(new RegExp(`^([${CN_CHARS}]+)点([${CN_CHARS}]+)$`));
  if (dec) {
    const int = parseCnInt(dec[1]);
    const frac = [...dec[2]].map((c) => CN_DIGIT[c]);
    if (int === null || frac.some((d) => d === undefined)) return null;
    return Number(`${int}.${frac.join('')}`);
  }

  return parseCnInt(s);
}

function parseCnInt(s: string): number | null {
  let section = 0;
  let number = 0;
  let seen = false;

  for (const ch of s) {
    if (CN_DIGIT[ch] !== undefined) {
      number = CN_DIGIT[ch];
      seen = true;
    } else if (CN_UNIT[ch]) {
      // 「十二」里的十前面没有数字，按 1 算
      section += (number || 1) * CN_UNIT[ch];
      number = 0;
      seen = true;
    } else {
      return null;
    }
  }

  return seen ? section + number : null;
}

/** 从一段话里抓第一个数字（阿拉伯或中文） */
/**
 * 从一段话里抓开头的数字（阿拉伯或中文）。
 *
 * 必须从开头开始，且后面紧跟单位、分隔或结束 —— 否则「一会儿」会被当成 1。
 */
const NUM_AT_START = new RegExp(`^\\s*(\\d+(?:\\.\\d+)?|[${CN_CHARS}]+点?[${CN_CHARS}]*)\\s*(.*)$`);
const UNIT_AFTER =
  /^(小时|钟头|分钟|分|秒|公里|千米|米|公斤|千克|斤|元|块|万|千|亿|页|星|次|天|个|h\b|min\b|km\b|kg\b)/i;

function firstNumber(s: string): number | null {
  const m = s.match(NUM_AT_START);
  if (!m) return null;
  const rest = m[2].trim();
  if (rest && !UNIT_AFTER.test(rest)) return null;
  return cnToNumber(m[1]);
}

/* ------------------------------------------------------------------ */

/** 半小时 / 一个半小时 / 两个半小时 → 分钟 */
function minutesOf(s: string): number | null {
  const half = s.match(/^(?:(\d+|[一两二三四五六七八九十]+)\s*个)?\s*半\s*(?:个)?\s*(?:小时|钟头|h)/i);
  if (half) {
    const n = (half[1] && cnToNumber(half[1])) || 0;
    return Math.round((n + 0.5) * 60);
  }

  const hm = s.match(
    new RegExp(`([\\d.]+|[${CN_CHARS}]+)\\s*(?:个)?\\s*(?:小时|钟头|h)\\s*(?:([\\d.]+|[${CN_CHARS}]+)\\s*(?:分钟|分|min))?`, 'i'),
  );
  if (hm) {
    const h = cnToNumber(hm[1]) ?? 0;
    const m = hm[2] ? cnToNumber(hm[2]) ?? 0 : 0;
    return Math.round(h * 60 + m);
  }

  const only = s.match(new RegExp(`([\\d.]+|[${CN_CHARS}]+)\\s*(?:分钟|分|min)`, 'i'));
  if (only) return cnToNumber(only[1]);

  return firstNumber(s);
}

/** 七小时 / 七个半小时 → 小时 */
function hoursOf(s: string): number | null {
  const half = s.match(/^(?:(\d+|[一两二三四五六七八九十]+)\s*个)?\s*半\s*(?:个)?\s*(?:小时|钟头|h)/i);
  if (half) {
    const n = (half[1] && cnToNumber(half[1])) || 0;
    return n + 0.5;
  }
  if (/(分钟|分|min)/i.test(s) && !/(小时|钟头|h)/i.test(s)) {
    const m = minutesOf(s);
    return m === null ? null : Math.round((m / 60) * 10) / 10;
  }
  return firstNumber(s);
}

/** 5 公里 / 5000 米 → 公里 */
function kmOf(s: string): number | null {
  const n = firstNumber(s);
  if (n === null) return null;
  if (/米/.test(s) && !/公里|千米|km/i.test(s)) return Math.round((n / 1000) * 100) / 100;
  return n;
}

/** 70.4 公斤 / 141 斤 → 公斤 */
function kgOf(s: string): number | null {
  const n = firstNumber(s);
  if (n === null) return null;
  if (/斤/.test(s) && !/公斤|千克|kg/i.test(s)) return Math.round(n * 0.5 * 10) / 10;
  return n;
}

/** 1.2万 / 1280 元 → 元 */
function moneyOf(s: string): number | null {
  const n = firstNumber(s);
  if (n === null) return null;
  if (/万/.test(s)) return Math.round(n * 10_000);
  if (/千/.test(s) && !/千克/.test(s)) return Math.round(n * 1000);
  if (/k/i.test(s) && !/kg|km/i.test(s)) return Math.round(n * 1000);
  return n;
}

const NUMERIC_FIELD_KEYS = new Set([
  'durationMin',
  'sleepHours',
  'distanceKm',
  'weightKg',
  'amount',
  'pages',
  'rating',
  'mood',
  'stress',
  'energy',
  'sleepQuality',
  'bodyFatPct',
  'restingHr',
  'rpe',
  'progress',
  'level',
  'days',
  'cost',
]);

/**
 * 把一个字段的值尽量换成数字。
 * 认不出来就原样返回 —— 让 schema 校验去拒，别在这里瞎猜。
 */
export function coerceFieldValue(field: string, raw: unknown): unknown {
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return raw;

  const s = raw.trim();
  if (!s) return raw;
  if (!NUMERIC_FIELD_KEYS.has(field)) return raw;

  let value: number | null = null;
  switch (field) {
    case 'durationMin':
      value = minutesOf(s);
      break;
    case 'sleepHours':
      value = hoursOf(s);
      break;
    case 'distanceKm':
      value = kmOf(s);
      break;
    case 'weightKg':
      value = kgOf(s);
      break;
    case 'amount':
    case 'cost':
      value = moneyOf(s);
      break;
    default:
      value = firstNumber(s);
  }

  return value === null ? raw : value;
}

/**
 * 主体名归一 —— 书名、技能名、地名、人名。
 *
 * 「《原则》」「原则」「 原则 」是同一本书；「Ｒust」「Rust」也一样。
 * 不做的后果是同一个主体在库里裂成好几条：技能树长出两支、书架上两本半。
 *
 * 只做安全的归一（全角转半角、折叠空白、去包裹符号），**不做同义词合并** ——
 * 「Rust 语言」和「Rust」要不要算一个，得靠人判断，机器猜会错。
 */
const SUBJECT_FIELDS = new Set(['name', 'title', 'place', 'personName', 'stageTitle', 'org']);

export function normalizeSubjectName(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    // 不剥 ASCII 方括号：占位符就是 [PII_QUOTED_1] 这种形状，
    // 剥掉它会让落库前的还原对不上号
    .replace(/^[《「『【（("'“‘]+/, '')
    .replace(/[》」』】）)"'”’]+$/, '')
    .trim();
}

export function isSubjectField(field: string): boolean {
  return SUBJECT_FIELDS.has(field);
}

/**
 * 记录标题兜底。
 *
 * 模型经常只给字段不给标题，界面上就成了「未命名」。这里按
 * 「主体名 → kind 中文名」的顺序取一个短语，保证每条记录都能被认出来。
 */
const TITLE_FIELDS = [
  'name',
  'title',
  'personName',
  'place',
  'book',
  'project',
  'goal',
  'city',
  'company',
  'school',
  'topic',
];

export function fallbackTitle(kind: string, fields: Record<string, unknown>): string {
  for (const key of TITLE_FIELDS) {
    const v = fields[key];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60);
  }
  return kindLabel(kind);
}
