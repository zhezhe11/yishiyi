/**
 * 日报：从会话里捞出「联网回答」并按天归档。
 *
 * 锁住三件事：只收真的联网查过的（有来源 + 有 agent 元信息）、
 * 问题能对上、日期按本地时区算。
 */

import { describe, expect, it } from 'vitest';

import {
  buildDailyBrief,
  collectBriefEntries,
  dayKey,
  daysWithBriefs,
  neighbourDay,
} from '@/lib/digest/daily-brief';
import type { ChatMessage } from '@/lib/db/ai-sessions';

const src = (title: string, url: string, site: string, verdict: '已证实' | '单源待证' = '已证实') => ({
  title,
  url,
  site,
  publishedAt: null,
  verdict,
});

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

function agentMsg(text: string, when: number, opts: Partial<ChatMessage> = {}): ChatMessage {
  return {
    role: 'ai',
    text,
    at: when,
    sources: [src('来源 A', 'https://a.com/1', 'a.com')],
    agent: { mode: 'search', queries: ['查询一'], rounds: 1, searchProvider: 'tavily', elapsedMs: 1200 },
    ...opts,
  };
}

const userMsg = (text: string, when: number): ChatMessage => ({ role: 'user', text, at: when });

describe('只收联网回答', () => {
  it('普通回答（没有来源）不进日报', () => {
    const entries = collectBriefEntries([
      {
        id: 's1',
        title: '会话一',
        messages: [userMsg('今天练了什么', at(2026, 11, 21)), { role: 'ai', text: '你练了肩', at: at(2026, 11, 21) }],
      },
    ]);
    expect(entries).toHaveLength(0);
  });

  it('有来源但缺 agent 元信息也不进', () => {
    const entries = collectBriefEntries([
      {
        id: 's1',
        title: '会话一',
        messages: [
          userMsg('q', at(2026, 11, 21)),
          { role: 'ai', text: 'a', at: at(2026, 11, 21), sources: [src('x', 'https://x.com', 'x.com')] },
        ],
      },
    ]);
    expect(entries).toHaveLength(0);
  });

  it('问题取前面最近的一条用户消息', () => {
    const entries = collectBriefEntries([
      {
        id: 's1',
        title: '会话一',
        messages: [
          userMsg('第一个问题', at(2026, 11, 21, 9)),
          agentMsg('第一个回答', at(2026, 11, 21, 9)),
          userMsg('第二个问题', at(2026, 11, 21, 10)),
          agentMsg('第二个回答', at(2026, 11, 21, 10)),
        ],
      },
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0].answer).toBe('第二个回答'); // 新的在前
    expect(entries[0].question).toBe('第二个问题');
    expect(entries[1].question).toBe('第一个问题');
  });

  it('带上模式与查询词', () => {
    const [e] = collectBriefEntries([
      {
        id: 's1',
        title: '会话一',
        messages: [userMsg('q', at(2026, 11, 21)), agentMsg('a', at(2026, 11, 21))],
      },
    ]);
    expect(e.mode).toBe('search');
    expect(e.queries).toEqual(['查询一']);
    expect(e.elapsedMs).toBe(1200);
  });
});

describe('按天归档', () => {
  const sessions = [
    {
      id: 's1',
      title: '会话一',
      messages: [
        userMsg('q1', at(2026, 11, 21, 9)),
        agentMsg('今天的回答', at(2026, 11, 21, 9), {
          sources: [src('A', 'https://a.com/1', 'a.com'), src('B', 'https://b.com/1', 'b.com')],
          agent: { mode: 'deep', queries: ['alpha', 'beta'], rounds: 2, searchProvider: 'tavily', elapsedMs: 3000 },
        }),
        userMsg('q2', at(2026, 11, 20, 9)),
        agentMsg('昨天的回答', at(2026, 11, 20, 9), {
          sources: [src('A', 'https://a.com/1', 'a.com', '单源待证')],
          agent: { mode: 'search', queries: ['alpha'], rounds: 1, searchProvider: 'tavily', elapsedMs: 900 },
        }),
      ],
    },
  ];

  it('只取当天', () => {
    const b = buildDailyBrief(sessions, new Date(2026, 10, 21, 15));
    expect(b.entries).toHaveLength(1);
    expect(b.entries[0].answer).toBe('今天的回答');
    expect(b.date).toBe('2026-11-21');
  });

  it('来源按 url 去重，站点按次数计', () => {
    const b = buildDailyBrief(sessions, new Date(2026, 10, 20, 15));
    expect(b.sourceCount).toBe(1);
    expect(b.sites).toEqual([{ site: 'a.com', count: 1 }]);
  });

  it('查询词去重', () => {
    const b = buildDailyBrief(sessions, new Date(2026, 10, 21, 15));
    expect(b.queries).toEqual(['alpha', 'beta']);
  });

  it('没有联网回答的那天是空的', () => {
    const b = buildDailyBrief(sessions, new Date(2026, 10, 19, 15));
    expect(b.entries).toHaveLength(0);
    expect(b.answerCount).toBe(0);
  });

  it('日期 key 用本地时区', () => {
    expect(dayKey(new Date(2026, 10, 21, 23, 59).getTime())).toBe('2026-11-21');
    expect(dayKey(new Date(2026, 10, 21, 0, 1).getTime())).toBe('2026-11-21');
  });
});

describe('有内容的日期', () => {
  const sessions = [
    {
      id: 's1',
      title: '会话',
      messages: [
        userMsg('q', at(2026, 11, 19)),
        agentMsg('a', at(2026, 11, 19)),
        agentMsg('b', at(2026, 11, 21)),
      ],
    },
  ];

  it('新到旧、去重', () => {
    expect(daysWithBriefs(sessions)).toEqual(['2026-11-21', '2026-11-19']);
  });

  it('前后一天只在有内容的日子里跳', () => {
    const days = daysWithBriefs(sessions);
    expect(neighbourDay(days, '2026-11-21', 1)).toBe('2026-11-19');
    expect(neighbourDay(days, '2026-11-19', -1)).toBe('2026-11-21');
    expect(neighbourDay(days, '2026-11-21', -1)).toBeNull();
  });
});
