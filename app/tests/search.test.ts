/**
 * 搜索服务适配与查询词解析。
 *
 * 三家返回形状不同，这里锁住「都能收成同一种结果」，以及
 * 「模型爱加编号和引号」这种真实情况。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { buildSearchRequest, parseSearchResponse, runSearch } from '@/lib/search/client';
import { fallbackQueries, hitsToItems, parseQueryLines } from '@/lib/digest/web';

describe('请求构造', () => {
  it('tavily：POST + body 里带 api_key', () => {
    const req = buildSearchRequest('tavily', 'tk', 'Rust 异步', 4);
    expect(req.url).toBe('https://api.tavily.com/search');
    expect(req.init.method).toBe('POST');
    const body = JSON.parse(String(req.init.body));
    expect(body).toMatchObject({ api_key: 'tk', query: 'Rust 异步', max_results: 4 });
  });

  it('brave：GET + 订阅头 + 编码查询词', () => {
    const req = buildSearchRequest('brave', 'bk', 'Rust 异步', 4);
    expect(req.url).toContain('q=Rust%20%E5%BC%82%E6%AD%A5');
    expect(req.url).toContain('count=4');
    expect(req.init.method).toBe('GET');
    const headers = req.init.headers as Record<string, string>;
    expect(headers['X-Subscription-Token']).toBe('bk');
  });

  it('serper：POST + X-API-KEY 头', () => {
    const req = buildSearchRequest('serper', 'sk', 'Rust 异步', 4);
    expect(req.url).toBe('https://google.serper.dev/search');
    const headers = req.init.headers as Record<string, string>;
    expect(headers['X-API-KEY']).toBe('sk');
    expect(JSON.parse(String(req.init.body))).toMatchObject({ q: 'Rust 异步', num: 4 });
  });
});

describe('响应解析', () => {
  it('tavily 的 results', () => {
    const hits = parseSearchResponse('tavily', {
      results: [
        {
          title: 'Rust 异步运行时',
          url: 'https://example.com/a',
          content: '讲了 Future 与调度',
          published_date: '2026-11-01T00:00:00Z',
        },
      ],
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].url).toBe('https://example.com/a');
    expect(hits[0].snippet).toContain('Future');
    expect(hits[0].publishedAt).toBe(Date.parse('2026-11-01T00:00:00Z'));
  });

  it('brave 的 web.results', () => {
    const hits = parseSearchResponse('brave', {
      web: {
        results: [
          { title: '标题', url: 'https://x.com/1', description: '描述', page_age: '2026-11-02T00:00:00Z' },
        ],
      },
    });
    expect(hits[0]).toMatchObject({ title: '标题', url: 'https://x.com/1', snippet: '描述' });
    expect(hits[0].publishedAt).toBe(Date.parse('2026-11-02T00:00:00Z'));
  });

  it('serper 的 organic', () => {
    const hits = parseSearchResponse('serper', {
      organic: [{ title: '标题', link: 'https://x.com/2', snippet: '片段' }],
    });
    expect(hits[0]).toMatchObject({ title: '标题', url: 'https://x.com/2', snippet: '片段' });
    // 相对时间不猜
    expect(hits[0].publishedAt).toBeNull();
  });

  it('缺标题或缺链接的条目丢掉', () => {
    const hits = parseSearchResponse('serper', {
      organic: [{ title: '', link: 'https://x.com/3' }, { title: '有标题没链接' }],
    });
    expect(hits).toHaveLength(0);
  });

  it('响应形状不对时返回空数组，不抛', () => {
    expect(parseSearchResponse('tavily', null)).toEqual([]);
    expect(parseSearchResponse('brave', {})).toEqual([]);
    expect(parseSearchResponse('serper', { organic: 'nope' })).toEqual([]);
  });

  it('标题里的高亮标签会被剥掉', () => {
    const hits = parseSearchResponse('brave', {
      web: { results: [{ title: 'Rust <b>异步</b>', url: 'https://x.com/4' }] },
    });
    expect(hits[0].title).toBe('Rust 异步');
  });
});

describe('查询词', () => {
  it('模型加编号、引号也能解析', () => {
    const text = '1. 2026 年 Rust 异步最新进展\n2、「Rust 并发实践」\n- Rust 生态本周';
    expect(parseQueryLines(text)).toEqual([
      '2026 年 Rust 异步最新进展',
      'Rust 并发实践',
      'Rust 生态本周',
    ]);
  });

  it('最多取三条，去重', () => {
    const text = 'a\na\nb\nc\nd';
    expect(parseQueryLines(text)).toEqual(['a', 'b', 'c']);
  });

  it('太长的行丢掉 —— 模型偶尔会写成一段话', () => {
    const long = '很'.repeat(80);
    expect(parseQueryLines(`${long}\n正常查询`)).toEqual(['正常查询']);
  });

  it('去掉「查询：」前缀', () => {
    expect(parseQueryLines('查询：Rust 异步')).toEqual(['Rust 异步']);
  });

  it('兜底查询词带年份和方向', () => {
    const qs = fallbackQueries('Rust', ['异步'], new Date(2026, 10, 21));
    expect(qs[0]).toContain('Rust');
    expect(qs[0]).toContain('2026');
    expect(qs.length).toBeGreaterThan(0);
  });
});

describe('命中转条目', () => {
  it('用链接做唯一键', () => {
    const items = hitsToItems([
      { title: 'A', url: 'https://a.com', snippet: 'x', publishedAt: null },
    ]);
    expect(items[0].guid).toBe('https://a.com');
    expect(items[0].link).toBe('https://a.com');
    expect(items[0].title).toBe('A');
  });
});

describe('发请求', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('把响应解析成命中', async () => {
    let seenUrl = '';
    globalThis.fetch = (async (url: string) => {
      seenUrl = String(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{ title: 'T', url: 'https://a.com', content: 'S' }],
        }),
      };
    }) as unknown as typeof fetch;

    const hits = await runSearch({ provider: 'tavily', apiKey: 'k', query: 'q' });
    expect(seenUrl).toBe('https://api.tavily.com/search');
    expect(hits).toHaveLength(1);
    expect(hits[0].url).toBe('https://a.com');
  });

  it('非 2xx 抛带状态码的错误', async () => {
    globalThis.fetch = (async () => ({
      ok: false,
      status: 401,
      text: async () => 'invalid api key',
    })) as unknown as typeof fetch;

    await expect(runSearch({ provider: 'brave', apiKey: 'bad', query: 'q' })).rejects.toThrow(
      /401/,
    );
  });

  it('浏览器里的跨域失败给一句能懂的话', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    await expect(runSearch({ provider: 'serper', apiKey: 'k', query: 'q' })).rejects.toThrow(
      /跨域/,
    );
  });
});
