/**
 * 来源展示与引用编号的兜底。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AiMessageList } from '@/components/ai/AiMessageList';
import { stripUnknownCitations } from '@/lib/agent/run';
import type { ChatMessage } from '@/lib/db/ai-sessions';

describe('stripUnknownCitations', () => {
  it('保留有效编号，丢掉越界编号', () => {
    expect(stripUnknownCitations('据 [1] 和 [9] 所说，[2] 如此。', 2)).toBe('据 [1] 和  所说，[2] 如此。');
  });

  it('没有编号时原样返回', () => {
    expect(stripUnknownCitations('普通回答', 3)).toBe('普通回答');
  });
});

const messages: ChatMessage[] = [
  {
    role: 'user',
    text: '最近 AI 编程工具有什么新东西？',
    at: 1,
  },
  {
    role: 'ai',
    text: '有两条值得注意 [1] [2]。',
    at: 2,
    sources: [
      {
        title: 'Cursor 发布新版本',
        url: 'https://example.com/cursor',
        site: 'example.com',
        publishedAt: null,
        verdict: '媒体单源',
      },
      {
        title: '官方更新日志',
        url: 'https://docs.example.com/log',
        site: 'docs.example.com',
        publishedAt: null,
        verdict: '已证实',
      },
    ],
    agent: {
      mode: 'search',
      queries: ['AI 编程工具 2026'],
      rounds: 1,
      searchProvider: 'tavily',
      elapsedMs: 1200,
    },
  },
];

const html = renderToStaticMarkup(
  <AiMessageList
    messages={messages}
    entities={[]}
    status="success"
    busy={false}
    undoing={null}
    onUndo={() => undefined}
    onOpenEntity={() => undefined}
    empty={<div />}
  />,
);

describe('来源列表', () => {
  it('渲染每条来源的标题、站点与结论', () => {
    expect(html).toContain('来源 · 2 条');
    expect(html).toContain('Cursor 发布新版本');
    expect(html).toContain('docs.example.com');
    expect(html).toContain('媒体单源');
    expect(html).toContain('已证实');
  });

  it('链接指向原文，并在新窗口打开', () => {
    expect(html).toContain('href="https://example.com/cursor"');
    expect(html).toContain('target="_blank"');
  });

  it('显示检索摘要（查询数、轮数、服务商）', () => {
    expect(html).toContain('1 条查询');
    expect(html).toContain('tavily');
  });
});
