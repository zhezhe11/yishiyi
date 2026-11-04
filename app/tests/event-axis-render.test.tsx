/**
 * 大事件轴的渲染冒烟测试。
 *
 * 纯计算的测试（tests/time-axis.test.ts）锁住算法，但锁不住「组件画不画得出来」。
 * 这里用服务端渲染跑一遍真实组件：轴、大事件标签、底噪、读数、图例都要在 HTML 里。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EventAxis, type AxisEvent } from '@/components/charts/EventAxis';

const events: AxisEvent[] = [
  {
    id: 'a',
    title: '搬到杭州，开始独立接项目',
    at: new Date('2024-03-01T00:00:00Z'),
    track: 'career',
    major: true,
    detail: '从杭州转成独立',
    stage: '独立开发者',
  },
  {
    id: 'b',
    title: '晋升为高级工程师',
    at: new Date('2025-06-10T00:00:00Z'),
    track: 'career',
    major: true,
  },
  {
    id: 'c',
    title: '开始读研究生',
    at: new Date('2026-04-05T00:00:00Z'),
    track: 'student',
    major: true,
  },
  { id: 'd', title: '一次普通训练', at: new Date('2025-02-02T00:00:00Z'), track: 'mixed', major: false },
  { id: 'e', title: '又一次训练', at: new Date('2025-02-09T00:00:00Z'), track: 'mixed', major: false },
];

describe('大事件轴渲染', () => {
  it('轴、大事件、读数、图例都在', () => {
    const html = renderToStaticMarkup(<EventAxis events={events} />);

    expect(html).toContain('aria-label="大事件轴"');
    // 大事件带标签（标题会截断到 11 字）
    expect(html).toContain('搬到杭州');
    expect(html).toContain('2024.03');
    // 读数
    expect(html).toContain('SPAN');
    expect(html).toContain('EVENTS');
    expect(html).toContain('MAJOR');
    // 图例
    expect(html).toContain('学生轨');
    expect(html).toContain('职场轨');
    expect(html).toContain('其余记录');
    // 交互提示
    expect(html).toContain('拖动平移');
    expect(html).toContain('复位');
  });

  it('大事件数量只数 major', () => {
    const html = renderToStaticMarkup(<EventAxis events={events} />);
    // MAJOR 3 —— 两条普通训练不算
    expect(html).toMatch(/MAJOR\s*<b[^>]*>3<\/b>/);
  });

  it('没有事件时不画轴', () => {
    const html = renderToStaticMarkup(<EventAxis events={[]} />);
    expect(html).toContain('还没有事件');
    expect(html).not.toContain('aria-label="大事件轴"');
  });

  it('只有普通事件也画得出来', () => {
    const html = renderToStaticMarkup(
      <EventAxis events={[events[3], events[4]]} />,
    );
    expect(html).toContain('aria-label="大事件轴"');
    expect(html).toContain('MAJOR');
  });
});
