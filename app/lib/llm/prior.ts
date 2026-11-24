/**
 * 分类先验 —— 从你自己的记录里，学「你以前怎么归类」。
 *
 * 模型对「刷题算学习还是阅读」这类判断没有个人上下文；而你自己的库里
 * 已经有一堆已经归好的记录。把它们压缩成几行提示，比再加一堆规则更省事，
 * 也天然贴合你的用语习惯。
 *
 * 注意：这些标题是真实值，注入提示前**必须过脱敏**（见 capture 里的用法）。
 */

export interface PriorSample {
  domain: string;
  kind: string;
  title: string | null;
}

/** 一行最多几个例子、总共最多几行 —— 提示词要短，不能把库搬进去 */
const PER_KIND = 2;
const MAX_LINES = 8;
const MAX_TITLE = 24;

export function buildClassificationPrior(samples: PriorSample[]): string {
  const groups = new Map<string, string[]>();

  for (const s of samples) {
    const title = (s.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const key = `${s.domain}·${s.kind}`;
    const list = groups.get(key) ?? [];
    if (list.includes(title)) continue;
    if (list.length >= PER_KIND) continue;
    list.push(title.length > MAX_TITLE ? title.slice(0, MAX_TITLE) : title);
    groups.set(key, list);
  }

  return [...groups.entries()]
    .slice(0, MAX_LINES)
    .map(([key, titles]) => `${key}：${titles.join(' / ')}`)
    .join('\n');
}

/** 拼成提示词里的一段；没有样本就返回空串 */
export function priorSection(prior: string): string {
  if (!prior.trim()) return '';
  return [
    '',
    '【你以往的分类习惯】（来自用户自己的历史记录，仅作参考，不改变上面的规则）',
    prior,
  ].join('\n');
}
