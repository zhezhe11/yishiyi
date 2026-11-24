/**
 * 平台结果 → 通用检索结果的形状转换。
 *
 * 检索来源固定为 B站 + Hacker News（GitHub 按话题另加），
 * 这里只负责把平台的 SourceHit 归一成 agent 认识的 SearchHit。
 */

import { heatText } from '@/lib/sources/format';
import type { SearchHit } from './types';
import type { SourceHit } from '@/lib/sources/types';

/**
 * 平台结果 → 通用搜索结果。
 *
 * 热度写进摘要前缀：模型看证据时能知道「这条是热门」，界面上另有单独的徽章。
 * 与 GitHub 现在的做法（`12 ⭐ · 描述`）保持一致。
 */
export function toSearchHits(hits: SourceHit[]): SearchHit[] {
  return hits.map((h) => ({
    title: h.title,
    url: h.url,
    snippet: h.heat ? `[${heatText(h.heat)}] ${h.snippet}`.trim() : h.snippet.trim(),
    publishedAt: h.publishedAt,
    heat: h.heat,
  }));
}
