/**
 * 标签栏与搜索框换成 React Aria 之后，至少保证结构没变味：
 * 语义、选中态、清空按钮都还在。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SearchBox } from '@/components/ui/SearchBox';
import { Tabs } from '@/components/ui/Tabs';

describe('Tabs', () => {
  const html = renderToStaticMarkup(
    <Tabs
      items={[
        { key: 'a', label: '城市' },
        { key: 'b', label: '书籍' },
      ]}
      value="b"
      onChange={() => undefined}
    />,
  );

  it('渲染成 tablist + tab', () => {
    expect(html).toContain('role="tablist"');
    expect((html.match(/role="tab"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('role="button"');
  });

  it('选中项带 on 类和 aria-selected', () => {
    expect(html).toContain('class="on"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');
  });

  it('不指向不存在的面板', () => {
    expect(html).not.toContain('aria-controls');
  });

  it('每个标签带 data-key，方向键切换后据此转移焦点', () => {
    expect(html).toContain('data-key="a"');
    expect(html).toContain('data-key="b"');
  });
});

describe('SearchBox', () => {
  const html = renderToStaticMarkup(
    <SearchBox value="" onChange={() => undefined} placeholder="搜日记" ariaLabel="搜索日记" />,
  );

  it('是搜索类型的输入框，带无障碍名称', () => {
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="搜索日记"');
    expect(html).toContain('placeholder="搜日记"');
  });

  it('空值时标记 data-empty，清空按钮由 CSS 隐藏', () => {
    expect(html).toContain('data-empty');
    expect(html).toContain('class="search-clear"');
  });

  it('有内容时不再标记 data-empty', () => {
    const filled = renderToStaticMarkup(
      <SearchBox value="杭州" onChange={() => undefined} ariaLabel="搜索" />,
    );
    expect(filled).not.toContain('data-empty');
  });
});
