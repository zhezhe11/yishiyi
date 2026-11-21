/**
 * 日报 —— 把「智能」里联网查过的回答按天汇总。
 *
 * 这不是又一套采集：内容就是 agent 当天真的检索过、核验过的东西。
 * 日报做的是**归档与回看**：今天问了什么、得到了什么、依据哪些页面。
 */

import type { AgentMode, MessageSource } from '@/lib/agent/types';
import type { ChatMessage } from '@/lib/db/ai-sessions';

export interface SessionLike {
  id: string;
  title: string;
  messages: ChatMessage[];
}

export interface BriefEntry {
  /** 点进去回到那条会话 */
  sessionId: string;
  sessionTitle: string;
  /** 这次回答对应的问题 */
  question: string;
  answer: string;
  at: number;
  mode: AgentMode;
  queries: string[];
  sources: MessageSource[];
  elapsedMs: number;
}

export interface DailyBrief {
  /** YYYY-MM-DD（本地） */
  date: string;
  entries: BriefEntry[];
  answerCount: number;
  /** 去重后的来源数与站点数 */
  sourceCount: number;
  sites: Array<{ site: string; count: number }>;
  /** 这一天用过的全部查询词（去重） */
  queries: string[];
}

export const MODE_LABEL: Record<AgentMode, string> = {
  search: '检索',
  deep: '深度',
  hot: '热点',
  watch: '跟踪',
};

/** 一天的 key —— 本地时区，跟用户看到的日期一致 */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 把会话摊成「联网回答」的流水 */
export function collectBriefEntries(sessions: SessionLike[]): BriefEntry[] {
  const out: BriefEntry[] = [];

  for (const s of sessions) {
    const msgs = s.messages ?? [];
    for (let i = 0; i < msgs.length; i += 1) {
      const m = msgs[i];
      // 只收真的联网查过的：有来源、有 agent 元信息
      if (m.role !== 'ai' || !m.sources?.length || !m.agent) continue;

      // 问题 = 它前面最近的一条用户消息
      let question = '';
      for (let k = i - 1; k >= 0; k -= 1) {
        if (msgs[k].role === 'user') {
          question = msgs[k].text;
          break;
        }
      }

      out.push({
        sessionId: s.id,
        sessionTitle: s.title,
        question,
        answer: m.text,
        at: m.at,
        mode: m.agent.mode,
        queries: m.agent.queries ?? [],
        sources: m.sources,
        elapsedMs: m.agent.elapsedMs ?? 0,
      });
    }
  }

  return out.sort((a, b) => b.at - a.at);
}

/** 某一天的日报 */
export function buildDailyBrief(sessions: SessionLike[], date: Date): DailyBrief {
  const key = dayKey(date.getTime());
  const entries = collectBriefEntries(sessions).filter((e) => dayKey(e.at) === key);

  const urls = new Set<string>();
  const siteMap = new Map<string, number>();
  const queries: string[] = [];

  for (const e of entries) {
    for (const s of e.sources) {
      urls.add(s.url);
      siteMap.set(s.site, (siteMap.get(s.site) ?? 0) + 1);
    }
    for (const q of e.queries) {
      if (!queries.includes(q)) queries.push(q);
    }
  }

  return {
    date: key,
    entries,
    answerCount: entries.length,
    sourceCount: urls.size,
    sites: [...siteMap.entries()]
      .map(([site, count]) => ({ site, count }))
      .sort((a, b) => b.count - a.count),
    queries,
  };
}

/** 有内容的所有日期，新到旧 —— 用来在日报里翻页 */
export function daysWithBriefs(sessions: SessionLike[]): string[] {
  const set = new Set(collectBriefEntries(sessions).map((e) => dayKey(e.at)));
  return [...set].sort((a, b) => (a < b ? 1 : -1));
}

/** 某天前后的一天（只在这几天里跳，不跳到空白） */
export function neighbourDay(days: string[], current: string, dir: -1 | 1): string | null {
  const i = days.indexOf(current);
  if (i === -1) return days[0] ?? null;
  const next = days[i + dir];
  return next ?? null;
}
