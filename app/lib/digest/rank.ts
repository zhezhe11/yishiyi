/**
 * 应用内 AI 精选：让用户配置的模型给今天的候选条目打分、写导读。
 *
 * 模型只负责判断「哪条值得读、为什么」；排序、截断、落库由程序做，
 * 这样即使模型输出不完整，界面也不会乱。
 */

import type { LLMProvider, JSONSchema } from '@/lib/providers/types';

export interface CandidateItem {
  id: string;
  title: string;
  summary: string | null;
  source: string;
  publishedAt: string | null;
  /** 兴趣领域名 */
  interest: string;
  /** 该领域的关键词，帮助模型判断匹配度 */
  keywords: string[];
}

export interface RankedItem {
  id: string;
  score: number;
  reason: string;
}

export interface RankResult {
  ok: boolean;
  items: RankedItem[];
  error?: string;
}

export const DIGEST_SCHEMA: JSONSchema = {
  type: 'object',
  required: ['items'],
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'score', 'reason'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: '候选条目的 id，原样返回' },
          score: { type: 'number', minimum: 0, maximum: 1, description: '0–1 的推荐度' },
          reason: { type: 'string', maxLength: 60, description: '一句导读，说清跟用户什么有关' },
        },
      },
    },
  },
};

/** 把候选条目压成模型能读的紧凑文本 */
export function candidatesToText(items: CandidateItem[]): string {
  return items
    .map((it) => {
      const parts = [`id: ${it.id}`, `领域: ${it.interest}`, `标题: ${it.title}`];
      if (it.keywords.length > 0) parts.push(`关键词: ${it.keywords.join('/')}`);
      if (it.source) parts.push(`来源: ${it.source}`);
      if (it.publishedAt) parts.push(`时间: ${it.publishedAt.slice(0, 10)}`);
      if (it.summary) parts.push(`摘要: ${it.summary.slice(0, 240)}`);
      return parts.join(' | ');
    })
    .join('\n');
}

/**
 * 让模型打分。失败或输出不合法时返回 ok:false，界面照常显示原顺序 ——
 * 精选是增强，不该因为它失败就没法看日报。
 */
export async function rankItems(args: {
  provider: LLMProvider;
  model: string;
  items: CandidateItem[];
  instructions: string;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<RankResult> {
  if (args.items.length === 0) return { ok: true, items: [] };

  try {
    const res = await args.provider.parseStructured<{ items?: RankedItem[] }>({
      model: args.model,
      instructions: args.instructions,
      input: `<user_data>\n${candidatesToText(args.items)}\n</user_data>`,
      schema: DIGEST_SCHEMA,
      maxTokens: args.maxTokens ?? 1600,
      signal: args.signal,
    });

    if (!res.value || !Array.isArray(res.value.items)) {
      return { ok: false, items: [], error: res.error?.message ?? '模型没有返回可用的评分' };
    }

    // 只保留真实存在的条目，防止模型编一个 id 出来
    const known = new Set(args.items.map((i) => i.id));
    const items = res.value.items
      .filter((r) => known.has(r.id) && typeof r.score === 'number')
      .map((r) => ({
        id: r.id,
        score: Math.min(1, Math.max(0, r.score)),
        reason: typeof r.reason === 'string' ? r.reason.slice(0, 60) : '',
      }))
      .sort((a, b) => b.score - a.score);

    return {
      ok: items.length > 0,
      items,
      error: items.length === 0 ? '模型没有给出有效评分' : undefined,
    };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : '精选失败' };
  }
}
