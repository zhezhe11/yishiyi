/**
 * 联网判断：陈述句仍然当记录，问句/指令才走 agent。
 */

import { describe, expect, it } from 'vitest';

import { looksLikeResearch, resolveIntent } from '@/lib/local/intent';

describe('looksLikeResearch', () => {
  it('问外部信息 → true', () => {
    expect(looksLikeResearch('最近 AI 编程工具有什么新东西？')).toBe(true);
    expect(looksLikeResearch('Rust 异步生态的最新进展是什么')).toBe(true);
  });

  it('行业 / 领域类问题 → true', () => {
    expect(looksLikeResearch('最近教育行业领域受到了什么影响')).toBe(true);
    expect(looksLikeResearch('这个行业的政策动向怎么样？')).toBe(true);
    expect(looksLikeResearch('半导体市场最近有什么变化')).toBe(true);
  });

  it('明确指令 → true', () => {
    expect(looksLikeResearch('查一下最近的开源模型')).toBe(true);
    expect(looksLikeResearch('帮我研究下向量数据库')).toBe(true);
  });

  it('陈述自己的事 → false', () => {
    expect(looksLikeResearch('我今天研究了 Rust 的所有权')).toBe(false);
    expect(looksLikeResearch('我最近练了三次肩')).toBe(false);
  });

  it('和自己的数据相关的问题 → false', () => {
    expect(looksLikeResearch('我这个月练了几次？')).toBe(false);
  });
});

describe('resolveIntent', () => {
  it('手动模式优先', () => {
    expect(resolveIntent('随便说说', 'research')).toBe('agent');
    expect(resolveIntent('最近有什么新闻', 'record')).toBe('record');
    expect(resolveIntent('我练了几次', 'chat')).toBe('chat');
  });

  it('自动模式下分流', () => {
    expect(resolveIntent('今天练了肩', 'auto')).toBe('record');
    expect(resolveIntent('我这个月练了几次？', 'auto')).toBe('chat');
    expect(resolveIntent('最近有什么新闻？', 'auto')).toBe('agent');
    expect(resolveIntent('最近教育行业领域受到了什么影响', 'auto')).toBe('agent');
  });
});
