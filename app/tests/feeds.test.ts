/**
 * Feed 解析。
 *
 * 锁住几件真会踩的事：RSS 与 Atom 结构不同、CDATA 包着的内容、
 * 摘要里的 HTML、以及转码服务返回的 JSON 形状。
 */

import { describe, expect, it } from 'vitest';

import { parseFeedJson, parseFeedXml, stripHtml } from '@/lib/feeds/parse';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>我的博客</title>
    <item>
      <title>写给自己的第一篇 Rust 笔记</title>
      <link>https://example.com/post/1</link>
      <guid>post-1</guid>
      <description><![CDATA[<p>所有权是 Rust 最难的部分，<b>借用检查器</b>会一直提醒你。</p>]]></description>
      <dc:creator>老王</dc:creator>
      <pubDate>Wed, 05 Nov 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>第二篇 &amp; 番外</title>
      <link>https://example.com/post/2</link>
      <description>没有 guid 的条目</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>频道</title>
  <entry>
    <title>一个视频：异步运行时</title>
    <id>tag:example.com,2026:1</id>
    <link href="https://example.com/watch?v=1"/>
    <summary>讲清楚了 async 到底解决了什么</summary>
    <author><name>李工</name></author>
    <published>2026-11-04T09:30:00Z</published>
  </entry>
</feed>`;

describe('RSS 解析', () => {
  const items = parseFeedXml(RSS);

  it('条目数对', () => {
    expect(items).toHaveLength(2);
  });

  it('标题与链接', () => {
    expect(items[0].title).toBe('写给自己的第一篇 Rust 笔记');
    expect(items[0].link).toBe('https://example.com/post/1');
  });

  it('CDATA 里的 HTML 被剥掉，只留文字', () => {
    expect(items[0].summary).toBe('所有权是 Rust 最难的部分， 借用检查器 会一直提醒你。');
    expect(items[0].summary).not.toContain('<p>');
    expect(items[0].summary).not.toContain('<b>');
  });

  it('作者取 dc:creator', () => {
    expect(items[0].author).toBe('老王');
  });

  it('日期能解析', () => {
    expect(items[0].publishedAt).toBe(Date.parse('Wed, 05 Nov 2026 08:00:00 GMT'));
  });

  it('实体被解码', () => {
    expect(items[1].title).toBe('第二篇 & 番外');
  });

  it('没有 guid 时退回链接', () => {
    expect(items[1].guid).toBe('https://example.com/post/2');
  });

  it('没有日期就是 null', () => {
    expect(items[1].publishedAt).toBeNull();
  });
});

describe('Atom 解析', () => {
  const items = parseFeedXml(ATOM);

  it('条目数对', () => {
    expect(items).toHaveLength(1);
  });

  it('link 从 href 属性取', () => {
    expect(items[0].link).toBe('https://example.com/watch?v=1');
  });

  it('id 当 guid', () => {
    expect(items[0].guid).toBe('tag:example.com,2026:1');
  });

  it('作者与日期', () => {
    expect(items[0].author).toBe('李工');
    expect(items[0].publishedAt).toBe(Date.parse('2026-11-04T09:30:00Z'));
  });
});

describe('转码服务的 JSON', () => {
  it('rss2json 的形状', () => {
    const items = parseFeedJson({
      status: 'ok',
      items: [
        {
          title: '一条',
          link: 'https://example.com/a',
          guid: 'a',
          description: '简介',
          pubDate: 'Wed, 05 Nov 2026 08:00:00 GMT',
          author: '某人',
        },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('一条');
    expect(items[0].link).toBe('https://example.com/a');
    expect(items[0].publishedAt).toBe(Date.parse('Wed, 05 Nov 2026 08:00:00 GMT'));
  });

  it('Google feed 的形状', () => {
    const items = parseFeedJson({
      feed: {
        entry: [{ title: { $t: '标题' }, link: [{ href: 'https://x.com/1' }] }],
      },
    });
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('标题');
    expect(items[0].link).toBe('https://x.com/1');
  });

  it('不是对象就返回空', () => {
    expect(parseFeedJson(null)).toEqual([]);
    expect(parseFeedJson('x')).toEqual([]);
    expect(parseFeedJson({})).toEqual([]);
  });
});

describe('剥 HTML', () => {
  it('标签去掉、实体留下', () => {
    expect(stripHtml('<p>你好 &amp; 再见<br/>世界</p>')).toBe('你好 & 再见 世界');
  });

  it('空白折叠', () => {
    expect(stripHtml('  很多   空白 ')).toBe('很多 空白');
  });
});
