/**
 * 画布的缩放与适配。
 *
 * 核心不变式：**缩放时光标底下的那个点不许动** —— 否则放大时图会从手里滑走。
 */

import { describe, expect, it } from 'vitest';

import { fitView, MAX_K, MIN_K, zoomAt, zoomTo, type View } from '@/lib/mindmap/view';

/** 画布坐标 → 内容坐标 */
const toContent = (v: View, lx: number) => (lx - v.x) / v.k;

describe('以光标为锚缩放', () => {
  it('锚点底下的内容不动', () => {
    const v: View = { k: 1, x: 40, y: 20 };
    const lx = 300;
    const before = toContent(v, lx);

    const z = zoomAt(v, lx, 120, 1.6);
    expect(z.k).toBeCloseTo(1.6, 5);
    expect(toContent(z, lx)).toBeCloseTo(before, 5);
  });

  it('缩小同样保持锚点', () => {
    const v: View = { k: 2, x: -100, y: 0 };
    const ly = 80;
    const before = (ly - v.y) / v.k;
    const z = zoomAt(v, 10, ly, 0.5);
    expect((ly - z.y) / z.k).toBeCloseTo(before, 5);
  });

  it('超出范围就夹住，返回原对象', () => {
    const big: View = { k: MAX_K, x: 0, y: 0 };
    expect(zoomAt(big, 10, 10, 2)).toBe(big);

    const small: View = { k: MIN_K, x: 0, y: 0 };
    expect(zoomAt(small, 10, 10, 0.5)).toBe(small);
  });

  it('zoomTo 直接到指定倍数', () => {
    const v: View = { k: 1, x: 0, y: 0 };
    expect(zoomTo(v, 100, 100, 2.5).k).toBeCloseTo(2.5, 5);
  });
});

describe('适配', () => {
  it('小图放大到刚好装下，并居中', () => {
    const v = fitView(600, 300, 300, 150, 16);
    // (600-32)/300 = 1.89；(300-32)/150 = 1.79 → 取小的
    expect(v.k).toBeCloseTo(268 / 150, 5);
    // 居中
    expect(v.x + (300 * v.k) / 2).toBeCloseTo(300, 5);
    expect(v.y + (150 * v.k) / 2).toBeCloseTo(150, 5);
  });

  it('大图缩小到装得下 —— 可以比手动缩放的下限还小', () => {
    const v = fitView(600, 300, 3000, 1500, 16);
    expect(v.k).toBeCloseTo(268 / 1500, 5);
    // 手动缩放的 MIN_K 管不到「适应」
    expect(v.k).toBeLessThan(MIN_K);
  });

  it('尺寸为 0 时退回单位视图', () => {
    expect(fitView(0, 0, 100, 100)).toEqual({ k: 1, x: 0, y: 0 });
  });
});
