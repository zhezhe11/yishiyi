/**
 * 名称归一化。
 *
 * 两个用途：
 *   · entity 的 uuidv5 去重键（§28.6）—— 跨设备建同名实体自动合并
 *   · metric_key 模板里的 {name} 替换 —— 保证指标键稳定
 */

/**
 * slug 化：小写、去空白、只保留字母数字（含 CJK）与连字符。
 *
 * 中文名保留原样 —— 「技能.中文名」这样的指标键完全可用。
 */
export function slugify(input: string): string {
  return input
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{Letter}\p{Number}\-_]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** 归一化名称，用于实体去重键 */
export function normalizeName(input: string): string {
  return slugify(input);
}
