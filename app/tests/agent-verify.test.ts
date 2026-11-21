/**
 * 来源核验：去重、分级、交叉印证、排序。
 */

import { describe, expect, it } from 'vitest';

import { assess, classifyHost, normalizeUrl, pickSources, titleSimilar } from '@/lib/agent/verify';

const hit = (title: string, url: string, at: number | null = null) => ({
  title,
  url,
  snippet: '',
  publishedAt: at,
});

describe('classifyHost', () => {
  it('政府与官方文档 → A', () => {
    expect(classifyHost('www.gov.cn')).toBe('A');
    expect(classifyHost('docs.github.com')).toBe('A');
    expect(classifyHost('openai.com')).toBe('A');
  });

  it('媒体 → B', () => {
    expect(classifyHost('36kr.com')).toBe('B');
    expect(classifyHost('www.theverge.com')).toBe('B');
  });

  it('其他 → C，短链 → D', () => {
    expect(classifyHost('blog.example.dev')).toBe('C');
    expect(classifyHost('t.cn')).toBe('D');
  });
});

describe('normalizeUrl', () => {
  it('去掉追踪参数和末尾斜杠', () => {
    expect(normalizeUrl('https://a.com/x/?utm_source=z&id=2')).toBe('https://a.com/x?id=2');
  });
});

describe('assess', () => {
  it('同一链接只留一条', () => {
    const out = assess([
      hit('A', 'https://a.com/x'),
      hit('A', 'https://a.com/x?utm_source=z'),
    ]);
    expect(out).toHaveLength(1);
  });

  it('官方单源直接已证实，媒体单源标媒体单源', () => {
    const out = assess([
      hit('政策发布', 'https://gov.cn/a'),
      hit('某报道', 'https://36kr.com/b'),
    ]);
    expect(out[0].verdict).toBe('已证实');
    expect(out[1].verdict).toBe('媒体单源');
  });

  it('两个独立域名报道同一件事 → 升为已证实', () => {
    const out = assess([
      hit('OpenAI 发布新模型 GPT-5', 'https://a.example.com/1'),
      hit('OpenAI 发布新模型 GPT-5', 'https://b.example.com/2'),
    ]);
    expect(out.every((s) => s.verdict === '已证实')).toBe(true);
  });

  it('短链标存疑', () => {
    const out = assess([hit('标题', 'https://t.cn/abc')]);
    expect(out[0].verdict).toBe('存疑');
  });
});

describe('titleSimilar', () => {
  it('相近标题为真，不相关为假', () => {
    expect(titleSimilar('OpenAI 发布 GPT-5', 'OpenAI 发布 GPT-5 模型')).toBe(true);
    expect(titleSimilar('Rust 异步生态', '做饭的十个技巧')).toBe(false);
  });
});

describe('pickSources', () => {
  it('官方优先，其次按时间新到旧', () => {
    const out = assess([
      hit('普通', 'https://news.example.com/1', 100),
      hit('官方', 'https://gov.cn/2', 50),
      hit('媒体', 'https://36kr.com/3', 200),
    ]);
    expect(pickSources(out, 3).map((s) => s.level)).toEqual(['A', 'B', 'C']);
  });
});
