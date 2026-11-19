/**
 * 宽松 JSON 抽取与修补 —— 降级链第 4 级（§5.5）。
 *
 * 中转站与弱模型经常吐出这些：markdown 围栏、前后废话、尾逗号、
 * 中文引号、JSON5 风格的单引号。这一步尽量把它们救回来。
 *
 * 救不回来的返回解析错误，由界面直接提示，不写入错误板块。
 */

/** 从文本里抽出 JSON 值。抽不出返回 undefined。 */
export function extractJson(text: string): unknown | undefined {
  const first = tryParse(text);
  if (first !== undefined) return first;

  // 去 BOM / 零宽字符
  const cleaned = text.replace(/^﻿/, '').replace(/[​-‍﻿]/g, '');

  const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenced) {
    const v = tryParse(fenced[1].trim());
    if (v !== undefined) return v;
  }

  const braced = sliceOutermost(cleaned, '{', '}');
  if (braced) {
    const v = tryParse(braced);
    if (v !== undefined) return v;
  }

  const bracketed = sliceOutermost(cleaned, '[', ']');
  if (bracketed) {
    const v = tryParse(bracketed);
    if (v !== undefined) return v;
  }

  return undefined;
}

/** 多次尝试：原样 → 修尾逗号 → 修引号 */
export function repairJson(text: string): unknown | undefined {
  if (!text) return undefined;

  const candidates = [
    text,
    sliceOutermost(text, '{', '}') ?? '',
    sliceOutermost(text, '[', ']') ?? '',
  ].filter((c) => c.length > 0);

  for (const base of candidates) {
    const direct = tryParse(base);
    if (direct !== undefined) return direct;

    const noTrailing = stripTrailingCommas(base);
    const v1 = tryParse(noTrailing);
    if (v1 !== undefined) return v1;

    const normalized = normalizeQuotes(noTrailing);
    const v2 = tryParse(normalized);
    if (v2 !== undefined) return v2;

    const escaped = escapeNewlinesInStrings(normalized);
    const v3 = tryParse(escaped);
    if (v3 !== undefined) return v3;
  }

  return undefined;
}

/* ------------------------------------------------------------------ */

function tryParse(text: string): unknown | undefined {
  const t = text.trim();
  if (!t) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

/** 取最外层的一对括号片段 */
export function sliceOutermost(
  text: string,
  open: string,
  close: string,
): string | undefined {
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end <= start) return undefined;
  return text.slice(start, end + 1);
}

/** 去掉 } 或 ] 前的多余逗号 */
export function stripTrailingCommas(text: string): string {
  return text.replace(/,(\s*[}\]])/g, '$1');
}

/** 中文引号与单引号 → 双引号（仅在文本里没有双引号时做，避免误伤） */
export function normalizeQuotes(text: string): string {
  let out = text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
  if (!out.includes('"')) {
    out = out.replace(/'/g, '"');
  }
  return out;
}

/**
 * 字符串字面量里的裸换行转义。
 * 模型偶尔会把多行文本直接塞进字符串，导致 JSON 非法。
 */
export function escapeNewlinesInStrings(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString && (ch === '\n' || ch === '\r')) {
      out += '\\n';
      continue;
    }
    out += ch;
  }
  return out;
}