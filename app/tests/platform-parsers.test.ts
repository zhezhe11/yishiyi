import { describe, expect, it } from 'vitest';

import { parseHackerNews } from '@/lib/sources/hackernews';

describe('parseHackerNews', () => {
  it('有外链用外链，没有就落到讨论页', () => {
    const hits = parseHackerNews(
      {
        hits: [
          {
            objectID: '1',
            title: 'Show HN: a thing',
            url: 'https://example.com/a',
            points: 120,
            num_comments: 42,
            created_at_i: 1_700_000_000,
          },
          { objectID: '2', title: 'Ask HN: something', url: null, points: 3 },
        ],
      },
      5,
    );
    expect(hits[0].url).toBe('https://example.com/a');
    expect(hits[0].snippet).toBe('120 分 · 42 条评论');
    expect(hits[0].heat).toEqual({ label: '点赞', value: 120 });
    expect(hits[0].publishedAt).toBe(1_700_000_000_000);

    expect(hits[1].url).toBe('https://news.ycombinator.com/item?id=2');
    expect(hits[1].heat).toEqual({ label: '点赞', value: 3 });
  });

  it('没有标题或地址的条目丢掉', () => {
    expect(parseHackerNews({ hits: [{ objectID: '3' }] }, 5)).toEqual([]);
    expect(parseHackerNews({ hits: [{ title: '无 id 无链接' }] }, 5)).toEqual([]);
  });
});
