/**
 * 规划：这一次要搜什么。
 *
 * 走结构化输出（parseStructured），不依赖 provider 的原生工具调用 ——
 * 用户配的多是第三方中转站，tools 支持参差，而降级链已经在两边都跑通了。
 */

import type { JSONSchema, LLMProvider } from '@/lib/providers/types';
import { fallbackQueries } from '@/lib/search/queries';
import { FOLLOWUP_INSTRUCTIONS, PLANNER_INSTRUCTIONS } from './prompts';
import type { AgentPlan, AgentMode } from './types';

export const PLAN_SCHEMA: JSONSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'queries'],
  properties: {
    mode: { type: 'string', enum: ['search', 'deep', 'hot', 'watch'] },
    queries: {
      type: 'array',
      items: { type: 'string' },
      maxItems: 4,
    },
    topic: { type: 'string' },
    watchAction: { type: 'string', enum: ['add', 'check', 'none'] },
  },
};

export interface PlanTurnArgs {
  provider: LLMProvider;
  model: string;
  /** 用户这句话 */
  text: string;
  /** 最近几轮，只取用户/AI 的纯文本 */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** 用户手动切到「研究」时强制 deep */
  forcedMode?: AgentMode;
  signal?: AbortSignal;
}

function cleanQueries(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((q): q is string => typeof q === 'string')
    .map((q) => q.trim())
    .filter((q) => q.length >= 2 && q.length <= 60)
    .slice(0, 4);
}

function asPlan(value: unknown, text: string, forced?: AgentMode): AgentPlan {
  const v = (value ?? {}) as Partial<AgentPlan>;
  const mode: AgentMode =
    forced ??
    (v.mode === 'deep' || v.mode === 'hot' || v.mode === 'watch' || v.mode === 'search'
      ? v.mode
      : 'search');
  const queries = cleanQueries(v.queries);
  return {
    mode,
    queries: queries.length > 0 ? queries : fallbackQueries(text, new Date()),
    topic: typeof v.topic === 'string' ? v.topic.trim().slice(0, 60) : undefined,
    watchAction:
      v.watchAction === 'add' || v.watchAction === 'check' ? v.watchAction : 'none',
  };
}

/** 规划失败（模型不支持结构化、超时）时也要能继续 —— 用兜底查询词 */
export async function planTurn(args: PlanTurnArgs): Promise<AgentPlan> {
  const historyText = (args.history ?? [])
    .slice(-2)
    .map((m) => `${m.role === 'user' ? '用户' : '你'}：${m.content.slice(0, 200)}`)
    .join('\n');

  const input = [
    historyText ? `最近的对话：\n${historyText}` : '',
    `<user_data>\n${args.text}\n</user_data>`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const res = await args.provider.parseStructured<AgentPlan>({
      model: args.model,
      instructions: PLANNER_INSTRUCTIONS,
      input,
      schema: PLAN_SCHEMA,
      maxTokens: 500,
      signal: args.signal,
    });
    if (!res.value) return asPlan(null, args.text, args.forcedMode);
    return asPlan(res.value, args.text, args.forcedMode);
  } catch {
    return asPlan(null, args.text, args.forcedMode);
  }
}

/** 深度模式的第二轮：基于已有标题补查询 */
export async function planFollowup(args: {
  provider: LLMProvider;
  model: string;
  text: string;
  titles: string[];
  signal?: AbortSignal;
}): Promise<string[]> {
  try {
    const res = await args.provider.parseStructured<{ queries?: string[] }>({
      model: args.model,
      instructions: FOLLOWUP_INSTRUCTIONS,
      input: [
        `<user_data>\n${args.text}\n</user_data>`,
        args.titles.length > 0
          ? `第一轮来源标题：\n${args.titles.map((t) => `- ${t}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['queries'],
        properties: { queries: { type: 'array', items: { type: 'string' }, maxItems: 2 } },
      },
      maxTokens: 300,
      signal: args.signal,
    });
    return cleanQueries(res.value?.queries).slice(0, 2);
  } catch {
    return [];
  }
}
