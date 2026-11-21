/**
 * 平台来源的选择与转换。
 *
 * 不是每个问题都值得去打四个平台：平台接口慢、还可能限流。
 * 这里只做粗判 —— 判错也不要紧，最多少一路来源。
 */

import { heatText } from '@/lib/sources/format';
import type { SearchHit } from '@/lib/search/client';
import type { SourceHit } from '@/lib/sources/types';
import type { AgentMode } from './types';

/** 要不要去 B站找 —— 热点模式必查，普通问答只在明显是视频内容时才查 */
export function wantsBilibili(text: string, mode: AgentMode): boolean {
  if (mode === 'hot') return true;
  return /(视频|b站|bilibili|up\s*主|直播|教程|课程|讲座|访谈|vlog)/i.test(text);
}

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
