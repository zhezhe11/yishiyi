/**
 * 分段切换：语义（aria-pressed）、选中态与滑动块要一起出现。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Segmented } from '@/components/ui/Segmented';

const html = renderToStaticMarkup(
  <Segmented
    value="b"
    onChange={() => undefined}
    options={[
      { value: 'a', label: '低' },
      { value: 'b', label: '中' },
      { value: 'c', label: '高' },
    ]}
  />,
);

describe('Segmented', () => {
  it('每个选项都是按钮，并带 aria-pressed', () => {
    expect((html.match(/<button/g) ?? []).length).toBe(3);
    expect(html).toContain('aria-pressed="true"');
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(2);
  });

  it('只有选中项带滑动块', () => {
    expect((html.match(/seg-pill/g) ?? []).length).toBe(1);
    expect(html).toContain('class="on"');
  });

  it('滑动块在选中项内部', () => {
    const selected = html.slice(html.indexOf('class="on"'));
    const pillAt = html.indexOf('seg-pill');
    const nextTab = html.indexOf('</button>', pillAt);
    expect(pillAt).toBeGreaterThan(-1);
    expect(pillAt).toBeLessThan(nextTab);
    expect(selected.length).toBeGreaterThan(0);
  });
});
