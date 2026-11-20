import { describe, expect, it } from 'vitest';

import { noteLabel } from '@/lib/mindmap/note-label';

describe('节点上的笔记标题', () => {
  it('没有笔记时是空串', () => {
    expect(noteLabel([])).toBe('');
  });

  it('一条笔记显示标题', () => {
    expect(noteLabel([{ id: 'n1', title: '时间块的关键' }])).toBe('📝 时间块的关键');
  });

  it('太长就截断', () => {
    const long = '这是一条特别特别长的笔记标题超过十二个字';
    const out = noteLabel([{ id: 'n1', title: long }]);
    expect(out.length).toBeLessThan(24);
    expect(out.endsWith('…')).toBe(true);
  });

  it('多条用 +N 提示', () => {
    expect(
      noteLabel([
        { id: 'n1', title: '第一条' },
        { id: 'n2', title: '第二条' },
        { id: 'n3', title: '第三条' },
      ]),
    ).toBe('📝 第一条 +2');
  });

  it('空标题兜底', () => {
    expect(noteLabel([{ id: 'n1', title: '   ' }])).toBe('📝 未命名笔记');
  });
});
