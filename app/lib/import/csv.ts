/**
 * CSV 解析（RFC 4180 的实用子集）。
 *
 * 自己写而不是引库：规则不多，但要处理几个真实文件里一定会遇到的坑 ——
 * BOM、CRLF、引号内的逗号与换行、双写引号转义。
 */

export interface CsvTable {
  header: string[];
  /** 数据行，已按 header 长度对齐 */
  rows: string[][];
}

/** 解析成二维数组 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;

  const pushCell = () => {
    row.push(cell);
    cell = '';
  };
  const pushRow = () => {
    pushCell();
    // 忽略完全空白的尾行
    if (row.length === 1 && row[0].trim() === '') {
      row = [];
      return;
    }
    rows.push(row);
    row = [];
  };

  while (i < src.length) {
    const ch = src[i];

    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      pushCell();
      i += 1;
      continue;
    }
    if (ch === '\r') {
      // CRLF 或裸 CR
      if (src[i + 1] === '\n') i += 1;
      pushRow();
      i += 1;
      continue;
    }
    if (ch === '\n') {
      pushRow();
      i += 1;
      continue;
    }

    cell += ch;
    i += 1;
  }

  // 最后一行没有换行符结尾
  if (cell.length > 0 || row.length > 0) pushRow();

  return rows;
}

/** 解析成带表头的表格；表头重名会自动加后缀 */
export function parseCsvTable(text: string): CsvTable {
  const raw = parseCsv(text);
  if (raw.length === 0) return { header: [], rows: [] };

  const header: string[] = [];
  const seen = new Map<string, number>();
  for (const h of raw[0]) {
    const name = h.trim();
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    header.push(n === 0 ? name : `${name}_${n + 1}`);
  }

  const rows = raw.slice(1).map((r) => {
    const out = [...r];
    while (out.length < header.length) out.push('');
    return out.slice(0, header.length);
  });

  return { header, rows };
}

/** 取某列的所有值（表头名 → 下标） */
export function columnIndex(header: string[], name: string): number {
  const exact = header.indexOf(name);
  if (exact >= 0) return exact;
  const lower = name.toLowerCase();
  return header.findIndex((h) => h.toLowerCase() === lower);
}

/**
 * 猜测日期列 —— 导入预览里用于自动推荐映射。
 * 判据：列名像日期，且抽样值大多能解析成日期。
 */
export function guessDateColumn(table: CsvTable): string | null {
  const dateish = /(date|time|日期|时间|when|start|end|发生)/i;
  const candidates = table.header.filter((h) => dateish.test(h));
  const pool = candidates.length > 0 ? candidates : table.header;

  for (const col of pool) {
    const idx = columnIndex(table.header, col);
    if (idx < 0) continue;
    const sample = table.rows.slice(0, 10).map((r) => r[idx]).filter(Boolean);
    if (sample.length === 0) continue;
    const ok = sample.filter((v) => parseDateValue(v) !== null).length;
    if (ok >= Math.ceil(sample.length * 0.6)) return col;
  }
  return null;
}

/**
 * 解析常见的日期写法。
 * 不猜歧义格式（如 03/04/2024）—— 猜错比失败更糟。
 */
export function parseDateValue(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;

  // 纯数字：Unix 秒 / 毫秒
  if (/^\d{10}$/.test(s)) return new Date(Number(s) * 1000);
  if (/^\d{13}$/.test(s)) return new Date(Number(s));

  // 歧义格式（03/04/2026 到底是 3 月 4 日还是 4 月 3 日）一律不猜 ——
  // 猜错比失败更糟，让用户自己把日期列写成 yyyy-MM-dd
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s)) return null;

  // ISO 与常见变体
  const normalized = s
    .replace(/^(\d{4})[./年](\d{1,2})[./月](\d{1,2})日?/, '$1-$2-$3')
    .replace(/\s+/, 'T');

  const d = new Date(normalized);
  if (!Number.isNaN(d.getTime())) return d;

  // 再试一次：yyyy/MM/dd HH:mm
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const dt = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
    );
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  return null;
}