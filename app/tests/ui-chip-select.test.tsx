/**
 * 单选芯片组：语义、选中态与共享滑块。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ChipSelect } from '@/components/ui/ChipSelect';

const html = renderToStaticMarkup(
  <ChipSelect
    ariaLabel="模块筛选"
    value="study"
    onChange={() => undefined}
    options={[
      { value: 'all', label: '全部' },
      { value: 'study', label: '学习' },
      { value: 'city', label: '城市' },
    ]}
  />,
);

describe('ChipSelect', () => {
  it('每个选项都是按钮，带 aria-pressed', () => {
    expect((html.match(/<button/g) ?? []).length).toBe(3);
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-pressed="true"');
  });

  it('只有选中项带滑块', () => {
    expect((html.match(/chip-pill/g) ?? []).length).toBe(1);
    expect(html).toContain('chip on');
  });

  it('整组有分组语义与名称', () => {
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="模块筛选"');
  });
});
