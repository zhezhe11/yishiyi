/**
 * 时间轴轨道：年份分组、事件条数与卡片内容都要在服务端渲染里出现。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TimelineRail, type TimelineGroup } from '@/components/timeline/TimelineRail';

const groups: TimelineGroup[] = [
  {
    year: 2026,
    items: [
      {
        id: 'a',
        title: '搬到杭州',
        detail: '从全职转成独立接项目。',
        stage: '独立开发者',
        track: 'career',
        at: new Date('2026-05-05T12:00:00'),
      },
    ],
  },
  {
    year: 2025,
    items: [
      {
        id: 'b',
        title: '晋升',
        detail: null,
        stage: null,
        track: 'work',
        at: new Date('2025-11-06T12:00:00'),
      },
      {
        id: 'c',
        title: '搬到上海',
        detail: null,
        stage: null,
        track: 'life',
        at: new Date('2025-03-01T12:00:00'),
      },
    ],
  },
];

const html = renderToStaticMarkup(<TimelineRail groups={groups} onOpen={() => undefined} />);

describe('TimelineRail', () => {
  it('按年份分组并标出条数', () => {
    expect(html).toContain('2026');
    expect(html).toContain('2025');
    expect(html).toContain('1 件');
    expect(html).toContain('2 件');
  });

  it('每条事件是一个可点击的按钮', () => {
    expect((html.match(/<button/g) ?? []).length).toBe(3);
  });

  it('标题、详情与阶段标签都在', () => {
    expect(html).toContain('搬到杭州');
    expect(html).toContain('从全职转成独立接项目。');
    expect(html).toContain('独立开发者');
  });

  it('没有阶段时不渲染空标签', () => {
    expect(html.match(/独立开发者/g)?.length).toBe(1);
  });

  it('日期列显示月日与星期', () => {
    expect(html).toContain('05.05');
    expect(html).toContain('周二');
  });
});
