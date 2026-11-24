/**
 * 跟踪清单：加主题、检查进展、取消。
 *
 * 检查时只做「有没有新链接」这一件事 —— 不让模型判断「算不算进展」，
 * 那样每次说法都会变。新增的判断是可复核的：这个 URL 之前见过没有。
 */

import type { DbClient } from '@/lib/db/client';
import {
  addWatchTopic,
  listWatchTopics,
  recordWatchHits,
  removeWatchTopic,
  touchWatchTopic,
  watchUrls,
} from '@/lib/db/watch';
import type { SearchProvider } from '@/lib/search/client';
import type { AgentSource } from './types';
import { runQueries } from './search';
import { assess, pickSources } from './verify';

export interface WatchTurnArgs {
  db: DbClient;
  userId: string;
  text: string;
  topic?: string;
  action: 'add' | 'check' | 'none';
  provider: SearchProvider;
  apiKey: string;
  maxResults: number;
  /** Key 在服务端：只发查询词 */
  remote?: boolean;
  signal?: AbortSignal;
  onFound?: (found: number) => void;
}

export interface WatchTurnResult {
  text: string;
  sources: AgentSource[];
  queries: string[];
}

const REMOVE = /(取消跟踪|不再跟踪|删掉跟踪|停止跟踪)/;
const COMMAND = /^(跟踪|关注|盯着)\s*[:：]?\s*/;
const CHECK = /(看看|检查|查查).{0,6}(跟踪|关注)|跟踪(都|清单|列表)/;

export function watchAction(text: string): 'add' | 'check' | 'remove' | null {
  if (REMOVE.test(text)) return 'remove';
  if (CHECK.test(text)) return 'check';
  if (COMMAND.test(text.trim())) return text.trim().replace(COMMAND, '').trim() ? 'add' : null;
  return null;
}

export async function runWatch(args: WatchTurnArgs): Promise<WatchTurnResult> {
  const text = args.text.trim();
  const cmd = watchAction(text);

  /* 取消 */
  if (cmd === 'remove') {
    const topic = (args.topic ?? text.replace(REMOVE, '').replace(/[:：]/g, '')).trim();
    if (!topic) {
      const all = await listWatchTopics(args.db, args.userId);
      if (all.length === 0) return { text: '跟踪清单是空的。', sources: [], queries: [] };
      await Promise.all(
        all.map((t) => removeWatchTopic(args.db, { userId: args.userId, topic: t.topic })),
      );
      return { text: `已清空跟踪清单（${all.length} 项）。`, sources: [], queries: [] };
    }
    const ok = await removeWatchTopic(args.db, { userId: args.userId, topic });
    return {
      text: ok ? `已取消跟踪「${topic}」。` : `跟踪清单里没有「${topic}」。`,
      sources: [],
      queries: [],
    };
  }

  /* 加入 */
  if (cmd === 'add' || (args.action === 'add' && args.topic)) {
    const topic = (args.topic ?? text.replace(COMMAND, '')).trim().slice(0, 60);
    if (!topic) {
      return { text: '要跟踪什么？写成「跟踪：主题」。', sources: [], queries: [] };
    }
    await addWatchTopic(args.db, { userId: args.userId, topic });
    return {
      text: `已加入跟踪：${topic}。以后问「看看跟踪的」，我会用检索对比有没有新内容。`,
      sources: [],
      queries: [],
    };
  }

  /* 检查 */
  const topics = await listWatchTopics(args.db, args.userId);
  if (topics.length === 0) {
    return {
      text: '跟踪清单是空的。先说一句「跟踪：AI 编程工具」这样的主题。',
      sources: [],
      queries: [],
    };
  }

  const lines: string[] = [];
  const allSources: AgentSource[] = [];
  const queries: string[] = [];
  let totalNew = 0;

  for (const t of topics.slice(0, 8)) {
    if (args.signal?.aborted) break;
    const q = `${t.topic} 最新 进展`;
    queries.push(q);
    const r = await runQueries({
      provider: args.provider,
      apiKey: args.apiKey,
      queries: [q],
      maxResults: args.maxResults,
      remote: args.remote,
      signal: args.signal,
    });
    const picked = pickSources(assess(r.hits), 5);
    args.onFound?.(allSources.length + picked.length);

    const seen = await watchUrls(args.db, t.id);
    const fresh = await recordWatchHits(args.db, {
      userId: args.userId,
      topicId: t.id,
      hits: picked.map((s) => ({ url: s.url, title: s.title })),
      seen,
    });

    await touchWatchTopic(args.db, {
      topicId: t.id,
      summary: fresh.length > 0 ? `新增 ${fresh.length} 条` : '无进展',
    });

    totalNew += fresh.length;
    if (fresh.length === 0) {
      lines.push(`${t.topic} · 无进展`);
    } else {
      lines.push(`${t.topic} · 新增 ${fresh.length} 条`);
      for (const f of fresh.slice(0, 3)) lines.push(`· ${f.title}`);
      allSources.push(...picked.filter((s) => fresh.some((f) => f.url === s.url)));
    }
  }

  const head =
    totalNew > 0
      ? `检查了 ${topics.length} 项跟踪 · 新增 ${totalNew} 条`
      : `检查了 ${topics.length} 项跟踪 · 都没有新内容`;

  return { text: [head, '', ...lines].join('\n'), sources: allSources, queries };
}
