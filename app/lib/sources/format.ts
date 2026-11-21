/**
 * 数字格式化 —— 平台热度用。
 *
 * 「45231 播放」不如「4.5万」一眼看懂，但也不能四舍五入到没有信息
 * （890 → 890，不是 0.9 千）。
 */

export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 100_000_000) return `${(n / 10000).toFixed(1)}万`;
  return `${(n / 100_000_000).toFixed(1)}亿`;
}

/** 「播放 4.5万」 */
export function heatText(heat: { label: string; value: number } | null | undefined): string {
  if (!heat) return '';
  return `${heat.label} ${formatCount(heat.value)}`;
}
