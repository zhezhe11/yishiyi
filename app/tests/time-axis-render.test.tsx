/**
 * 数轴的渲染冒烟测试。
 *
 * 纯计算的测试（tests/time-axis.test.ts）锁住算法，但锁不住「组件画不画得出来」。
 * 这里用服务端渲染跑一遍真实组件：标签、刻度、空档标注、图例都要在 HTML 里。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TimeAxis } from '@/components/charts/TimeAxis';

const events = [
  { id: 'a', title: '搬到杭州，开始独立接项目', at: new Date('2024-03-01T00:00:00Z'), track: 'career' },
  { id: 'b', title: '从全职转成独立', at: new Date('2025-06-10T00:00:00Z'), track: 'career' },
  { id: 'c', title: '开始读研究生', at: new Date('2026-04-05T00:00:00Z'), track: 'student' },
];

describe('数轴渲染', () => {
  it('画得出轴：事件、刻度、图例都在', () => {
    const html = renderToStaticMarkup(<TimeAxis events={events} />);

    // 轴本体
    expect(html).toContain('aria-label="事件时间数轴"');
    // 每个事件一个点 + 一个原生 title
    expect(html).toContain('搬到杭州，开始独立接项目');
    expect(html).toContain('开始读研究生');
    // 刻度文字
    expect(html).toMatch(/20\d\d/);
    // 两端的完整日期
    expect(html).toContain('2024.03.01');
    expect(html).toContain('2026.04.05');
    // 图例
    expect(html).toContain('学生轨');
    expect(html).toContain('职场轨');
    // 汇总
    expect(html).toContain('跨度');
    expect(html).toContain('最长空档');
  });

  it('没有事件时不画轴，只给一句话', () => {
    const html = renderToStaticMarkup(<TimeAxis events={[]} />);
    expect(html).toContain('还没有事件');
    expect(html).not.toContain('aria-label="事件时间数轴"');
  });

  it('单点也能画 —— 跨度给最小值', () => {
    const html = renderToStaticMarkup(
      <TimeAxis events={[events[0]]} />,
    );
    expect(html).toContain('aria-label="事件时间数轴"');
    expect(html).toContain('跨度');
  });
});
