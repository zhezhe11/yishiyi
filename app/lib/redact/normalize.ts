/**
 * 文本归一化与位置映射（§26.3）。
 *
 * 归一化会改变长度（全角→半角、NFKC 展开、去空白），
 * 所以必须维护位置映射表，才能把命中位置映射回原文。
 */

/** 归一化：小写、全角转半角、去掉所有空白 */
export function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[\s　 ]+/g, '');
}

export interface NormalizedText {
  norm: string;
  /** map[i] = norm 第 i 个字符对应的原文下标 */
  map: number[];
}

/**
 * 归一化并记录位置映射。
 *
 * NFKC 可能把一个字符展开成多个（如 ǆ → dž），
 * 展开后的每个字符都映射回原文的同一个下标。
 */
export function normalizeWithMap(s: string): NormalizedText {
  let norm = '';
  const map: number[] = [];

  for (let i = 0; i < s.length; ) {
    const ch = s[i];

    // 空白直接丢弃
    if (/[\s　 ]/.test(ch)) {
      i += 1;
      continue;
    }

    const nf = ch.normalize('NFKC');
    for (let k = 0; k < nf.length; k++) {
      norm += nf[k].toLowerCase();
      map.push(i);
    }
    i += 1;
  }

  return { norm, map };
}

/**
 * 把归一化空间 [start, end) 映射回原文范围。
 */
export function toOriginalRange(
  map: number[],
  start: number,
  end: number,
): { start: number; end: number } | null {
  if (start >= map.length) return null;
  const from = map[start];
  const to = map[Math.min(end, map.length) - 1] + 1;
  return { start: from, end: to };
}
