/**
 * 版面组件的渲染冒烟测试。
 *
 * 纯解析的测试（tests/edition.test.ts）锁住数据，这里锁住「版面真的画得出来」：
 * 报头、头条、栏目、判断、追踪、页脚都得在 HTML 里。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EditionView } from '@/components/digest/EditionView';
import type { Edition } from '@/lib/digest/edition';

const edition: Edition = {
  date: '2026-11-07',
  weekday: '星期六',
  issue: '第 001 期',
  stats: { raw: 88, kept: 29, verified: 12, sources: 9, note: 'RSS 68 + 政策 2' },
  headline: {
    id: 'h1',
    title: '美国中期选举反噬数据中心扩张',
    url: 'https://techcrunch.com/x',
    source: '多源交叉',
    time: '2026-11-07',
    level: 'A',
    verdict: '已证实',
    confidence: '高',
    priority: 'P0',
    R: 3,
    I: 5,
    U: 2,
    summary: '事实：41 项公投中 40 项倾向限制。',
    impact: '算力扩张政治成本上升。',
  },
  columns: [
    {
      title: '政策与监管',
      items: [
        {
          id: 'pol-1',
          title: '国办发布文件',
          url: 'https://gov.cn/x',
          source: '中国政府网',
          time: '2026-10-23',
          level: 'A',
          verdict: '已证实',
          confidence: '高',
          priority: 'P0',
          R: 5,
          I: 4,
          U: 3,
          summary: '发文机关为国务院办公厅。',
          impact: '政策语境倾向于双目标。',
        },
      ],
    },
  ],
  assessment: {
    climate: '两股力量同时收紧。',
    fit: '与你的方向相关。',
    shortTerm: '短期看细则。',
    midTerm: '中期看岗位。',
    actions: ['读完原文'],
  },
  predictions: [
    {
      domain: '中国 AI 就业政策',
      trend: '从鼓励转向双目标',
      confidence: '中',
      evidence: ['文件标题'],
      watch: '配套细则',
      falsify: '细则只谈产业',
    },
  ],
  footer: '本期 RSS 68 条。',
};

const dates = [
  { date: '2026-11-07', issue: '第 001 期', source: 'skill' as const, kept: 29 },
  { date: '2026-11-06', issue: '第 000 期', source: 'quick' as const, kept: 8 },
];

describe('版面渲染', () => {
  it('报头、头条、栏目、判断、追踪、页脚都在', () => {
    const html = renderToStaticMarkup(
      <EditionView edition={edition} dates={dates} onPickDate={() => {}} />,
    );

    // 报头
    expect(html).toContain('壹时一 · 日报');
    expect(html).toContain('2026.11.07');
    expect(html).toContain('第 001 期');
    expect(html).toContain('已证实');
    expect(html).toContain('9');

    // 头条
    expect(html).toContain('美国中期选举反噬数据中心扩张');
    expect(html).toContain('与你有关');

    // 栏目
    expect(html).toContain('政策与监管');
    expect(html).toContain('国办发布文件');

    // 判断与追踪
    expect(html).toContain('今日判断');
    expect(html).toContain('两股力量同时收紧');
    expect(html).toContain('在追踪');
    expect(html).toContain('错判信号');

    // 页脚
    expect(html).toContain('RSS 68 条');
  });

  it('往期只列已有的日期', () => {
    const html = renderToStaticMarkup(
      <EditionView edition={edition} dates={dates} onPickDate={() => {}} />,
    );
    expect(html).toContain('11-06');
    expect(html).toContain('11-07');
  });

  it('没有版面时给导入入口', () => {
    const html = renderToStaticMarkup(
      <EditionView edition={null} dates={[]} onPickDate={() => {}} onImport={() => {}} />,
    );
    expect(html).toContain('今天还没有版面');
    expect(html).toContain('导入一份版面');
  });

  it('条目缺链接时明确标出来，而不是给一个假链接', () => {
    const noUrl: Edition = {
      ...edition,
      headline: { ...edition.headline!, url: '' },
      columns: [],
    };
    const html = renderToStaticMarkup(
      <EditionView edition={noUrl} dates={[]} onPickDate={() => {}} />,
    );
    expect(html).toContain('原文链接缺失');
    expect(html).not.toContain('href=""');
  });
});
