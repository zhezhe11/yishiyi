/**
 * 下拉与可搜索选择换成 React Aria 之后，确认触发按钮、选中文案和输入框都还在。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SearchSelect } from '@/components/ui/SearchSelect';
import { Select } from '@/components/ui/Select';

const OPTIONS = [
  { value: 'city', label: '城市' },
  { value: 'book', label: '书籍' },
];

describe('Select', () => {
  it('选中项的文字出现在触发按钮上', () => {
    const html = renderToStaticMarkup(
      <Select ariaLabel="选择类型" value="book" onChange={() => undefined} options={OPTIONS} />,
    );
    expect(html).toContain('aria-label="选择类型"');
    expect(html).toContain('书籍');
    expect(html).not.toContain('城市');
  });

  it('没有选中值时显示占位符，并标记 data-placeholder', () => {
    const html = renderToStaticMarkup(
      <Select
        ariaLabel="选择类型"
        value=""
        onChange={() => undefined}
        options={OPTIONS}
        placeholder="挑一个"
      />,
    );
    expect(html).toContain('挑一个');
    expect(html).toContain('data-placeholder');
  });

  it('触发器可以禁用', () => {
    const html = renderToStaticMarkup(
      <Select ariaLabel="选择类型" value="city" onChange={() => undefined} options={OPTIONS} disabled />,
    );
    expect(html).toContain('disabled');
  });
});

describe('SearchSelect', () => {
  const html = renderToStaticMarkup(
    <SearchSelect
      ariaLabel="关联到已有对象"
      placeholder="＋ 关联…"
      options={[{ value: '1', label: '人：老周' }]}
      onPick={() => undefined}
    />,
  );

  it('渲染成输入框，带无障碍名称与占位符', () => {
    expect(html).toContain('aria-label="关联到已有对象"');
    expect(html).toContain('placeholder="＋ 关联…"');
    expect(html).toContain('role="combobox"');
  });

  it('有展开按钮', () => {
    expect(html).toContain('aria-label="展开选项"');
  });

  it('未展开时不把选项塞进 DOM', () => {
    expect(html).not.toContain('人：老周');
  });
});
