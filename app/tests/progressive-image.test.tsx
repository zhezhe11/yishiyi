/**
 * 渐进加载的图片：先铺底再淡入，加载完才把 loaded 挂上。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ProgressiveImage } from '@/components/ui/ProgressiveImage';

describe('ProgressiveImage', () => {
  it('初始渲染带骨架，图片透明', () => {
    const html = renderToStaticMarkup(<ProgressiveImage src="data:image/png;base64,AAA" alt="泉州" />);
    expect(html).toContain('class="pimg"');
    expect(html).not.toContain('pimg loaded');
    expect(html).toContain('alt="泉州"');
  });

  it('懒加载与异步解码，避免一次解一堆大图', () => {
    const html = renderToStaticMarkup(<ProgressiveImage src="x" alt="a" />);
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });

  it('外层是 span —— 放在 button 里也合语法', () => {
    const html = renderToStaticMarkup(<ProgressiveImage src="x" alt="a" />);
    expect(html.startsWith('<span')).toBe(true);
  });
});
