/**
 * 检索词的清洗与兜底 —— 纯函数，方便单独测。
 *
 * 模型给查询词很少严格听话：带编号、带引号、带「查询：」前缀。
 * 这里统一收拾干净，再交给检索层。
 */

/** 一次规划最多几条查询 —— 每条都要打一轮平台接口 */
export const MAX_QUERIES = 6;

/** 规划不可用时的兜底查询词 */
export function fallbackQueries(topic: string, since: Date): string[] {
  const year = since.getFullYear();
  return [`${topic} 最新 进展 ${year}`.trim(), `${topic} 本周 新闻`.trim()].filter(
    (q, i, arr) => q && arr.indexOf(q) === i,
  );
}

/**
 * 从模型回复里抠出查询词。
 * 容忍编号、短横线、引号 —— 模型很少严格听话。
 */
export function parseQueryLines(text: string, limit = MAX_QUERIES): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^[-*•]\s*/, '')
      .replace(/^\d+[.、)]\s*/, '')
      .replace(/^["「『]|["」』]$/g, '')
      .trim();
    if (!line) continue;
    if (line.length > 60) continue;
    const q = line.replace(/^(查询|search)\s*[:：]\s*/i, '').trim();
    if (!q) continue;
    if (!out.includes(q)) out.push(q);
    if (out.length >= limit) break;
  }
  return out;
}
