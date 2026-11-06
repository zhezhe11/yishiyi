/**
 * skill 里那份解析器必须和 app 里的给出同样的结果。
 *
 * 解析器写了两份 —— skill 的要能单独拷走跑，app 的要能被应用引用。
 * 代价是可能分叉，这个测试就是盯着那条缝的。
 */

import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  parseFeedJson as appJson,
  parseFeedXml as appXml,
} from '@/lib/feeds/parse';

// 动态引入：路径不是字面量，TS 不做静态解析（skill 脚本是纯 JS，没有类型声明）
const SKILL_URL = pathToFileURL(
  resolve(process.cwd(), '..', '.claude/skills/daily-digest/scripts/fetch.mjs'),
).href;

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>博客</title>
    <item>
      <title>第一篇 &amp; 说明</title>
      <link>https://example.com/a</link>
      <guid>a</guid>
      <description><![CDATA[<p>带 <b>HTML</b> 的摘要</p>]]></description>
      <dc:creator>老王</dc:creator>
      <pubDate>Wed, 05 Nov 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>第二篇</title>
      <link>https://example.com/b</link>
      <description>没有 guid</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>一个视频</title>
    <id>tag:example.com,2026:1</id>
    <link href="https://example.com/watch?v=1"/>
    <summary>讲清楚了</summary>
    <author><name>李工</name></author>
    <published>2026-11-04T09:30:00Z</published>
  </entry>
</feed>`;

describe('skill 与 app 的解析器一致', () => {
  it('RSS 解析结果一样', async () => {
    const skill = await loadSkill();
    expect(skill.parseFeedXml(RSS)).toEqual(appXml(RSS));
  });

  it('Atom 解析结果一样', async () => {
    const skill = await loadSkill();
    expect(skill.parseFeedXml(ATOM)).toEqual(appXml(ATOM));
  });

  it('JSON 解析结果一样', async () => {
    const skill = await loadSkill();
    const json = {
      items: [
        {
          title: '一条',
          link: 'https://example.com/a',
          guid: 'a',
          description: '简介',
          pubDate: 'Wed, 05 Nov 2026 08:00:00 GMT',
        },
      ],
    };
    expect(skill.parseFeedJson(json)).toEqual(appJson(json));
  });

  it('两边都真的解析出了东西 —— 免得「一致」是因为都返回空', async () => {
    const skill = await loadSkill();
    expect(appXml(RSS)).toHaveLength(2);
    expect(skill.parseFeedXml(RSS)).toHaveLength(2);
  });
});

async function loadSkill(): Promise<{
  parseFeedXml: (xml: string) => unknown[];
  parseFeedJson: (json: unknown) => unknown[];
}> {
  const mod = (await import(/* @vite-ignore */ SKILL_URL)) as {
    parseFeedXml: (xml: string) => unknown[];
    parseFeedJson: (json: unknown) => unknown[];
  };
  return mod;
}
