/**
 * 思维导图：Markdown 解析 + 树操作（拖拽改父子关系靠的就是后者）。
 */

import { describe, expect, it } from 'vitest';

import { countNodes, parseMarkdownTree, treeToMarkdown } from '@/lib/mindmap/markdown';
import {
  addChild,
  adjustAfterRemoval,
  findPathByName,
  hasChildren,
  isSibling,
  moveNode,
  moveSibling,
  nodeAt,
  removeNode,
  renameNode,
} from '@/lib/mindmap/tree';
import { layout } from '@/lib/mindmap/layout';
import type { TreeNode } from '@/lib/mindmap/layout';

const tree: TreeNode = {
  name: '书',
  children: [
    { name: 'A', children: [{ name: 'A1' }, { name: 'A2' }] },
    { name: 'B' },
    { name: 'C' },
  ],
};

describe('Markdown → 树', () => {
  it('标题与列表混写', () => {
    const t = parseMarkdownTree('# 原则\n## 第一部分\n- 拥抱现实\n  - 痛苦 + 反思\n## 第二部分\n- 五步流程');
    expect(t?.name).toBe('原则');
    expect(t?.children?.map((c) => c.name)).toEqual(['第一部分', '第二部分']);
    expect(t?.children?.[0].children?.[0].name).toBe('拥抱现实');
    expect(t?.children?.[0].children?.[0].children?.[0].name).toBe('痛苦 + 反思');
  });

  it('纯缩进列表：单个顶层项就是根', () => {
    const t = parseMarkdownTree('- 书\n  - 一章\n  - 二章');
    expect(t).toEqual({ name: '书', children: [{ name: '一章' }, { name: '二章' }] });
  });

  it('纯缩进列表：多个顶层项归到一个「导图」根下', () => {
    const t = parseMarkdownTree('- A\n- B');
    expect(t?.name).toBe('导图');
    expect(t?.children?.map((c) => c.name)).toEqual(['A', 'B']);
  });

  it('链接只留文字，强调符号去掉', () => {
    const t = parseMarkdownTree('# [真名](https://x.com)\n- **重点**');
    expect(t?.name).toBe('真名');
    expect(t?.children?.[0].name).toBe('重点');
  });

  it('代码块里的 # 不算标题', () => {
    const t = parseMarkdownTree('# 书\n```\n# 这不是标题\n```\n- 真的');
    expect(t?.children?.map((c) => c.name)).toEqual(['真的']);
  });

  it('空内容返回 null', () => {
    expect(parseMarkdownTree('')).toBeNull();
    expect(parseMarkdownTree('只是普通的一段话')).toBeNull();
  });

  it('第二个一级标题不丢，挂在根下面', () => {
    const t = parseMarkdownTree('# 一\n# 二');
    expect(t?.name).toBe('一');
    expect(t?.children?.map((c) => c.name)).toEqual(['二']);
  });
});

describe('树 → Markdown', () => {
  it('导出是合法 Markdown，能再读回来', () => {
    const md = treeToMarkdown(tree);
    expect(md.split('\n')[0]).toBe('- 书');
    expect(parseMarkdownTree(md)).toEqual(tree);
  });

  it('数节点', () => {
    expect(countNodes(tree)).toBe(6);
    expect(countNodes(null)).toBe(0);
  });
});

describe('树操作', () => {
  it('按路径取节点', () => {
    expect(nodeAt(tree, [])?.name).toBe('书');
    expect(nodeAt(tree, [0, 1])?.name).toBe('A2');
    expect(nodeAt(tree, [9])).toBeNull();
  });

  it('改名不动别的', () => {
    const next = renameNode(tree, [1], 'B2');
    expect(nodeAt(next, [1])?.name).toBe('B2');
    expect(nodeAt(next, [0, 0])?.name).toBe('A1');
    // 原树没被改
    expect(nodeAt(tree, [1])?.name).toBe('B');
  });

  it('加子节点，返回新路径', () => {
    const { tree: next, path } = addChild(tree, [1], 'B1');
    expect(path).toEqual([1, 0]);
    expect(nodeAt(next, path)?.name).toBe('B1');
  });

  it('删节点连子树一起走', () => {
    const next = removeNode(tree, [0]);
    expect(next?.children?.map((c) => c.name)).toEqual(['B', 'C']);
  });

  it('根删不掉', () => {
    expect(removeNode(tree, [])).toBeNull();
  });

  it('拖拽：把 C 挂到 A 下面', () => {
    const next = moveNode(tree, [2], [0]);
    expect(nodeAt(next!, [0])?.children?.map((c) => c.name)).toEqual(['A1', 'A2', 'C']);
    expect(next?.children?.map((c) => c.name)).toEqual(['A', 'B']);
  });

  it('拖拽：把 A 拖到排在它后面的 B 下面 —— 下标要修正', () => {
    const next = moveNode(tree, [0], [1]);
    // A 被摘掉后，原 [1] 的 B 变成 [0]
    expect(next?.children?.map((c) => c.name)).toEqual(['B', 'C']);
    expect(nodeAt(next!, [0, 0])?.name).toBe('A');
  });

  it('拖拽：不能拖到自己身上', () => {
    expect(moveNode(tree, [0], [0])).toBeNull();
  });

  it('拖拽：不能拖进自己的子树（会成环）', () => {
    expect(moveNode(tree, [0], [0, 0])).toBeNull();
  });

  it('拖拽：根节点不能动', () => {
    expect(moveNode(tree, [], [0])).toBeNull();
  });

  it('删掉前面的兄弟之后，目标路径减一；别的分支不动', () => {
    expect(adjustAfterRemoval([2, 1], [1])).toEqual([1, 1]);
    expect(adjustAfterRemoval([0, 1], [2])).toEqual([0, 1]);
    // 更深的删除不影响更浅的目标
    expect(adjustAfterRemoval([3], [0, 5])).toEqual([3]);
    // 同一个父节点、排在被删节点后面的兄弟要挪
    expect(adjustAfterRemoval([0, 3], [0, 1])).toEqual([0, 2]);
  });
});

describe('按名字找路径', () => {
  it('找得到', () => {
    expect(findPathByName(tree, '书')).toEqual([]);
    expect(findPathByName(tree, 'A2')).toEqual([0, 1]);
    expect(findPathByName(tree, 'C')).toEqual([2]);
  });

  it('找不到返回 null', () => {
    expect(findPathByName(tree, '不存在')).toBeNull();
  });

  it('同名节点取先遇到的那个', () => {
    const dup: TreeNode = {
      name: '根',
      children: [{ name: 'X' }, { name: 'X' }],
    };
    expect(findPathByName(dup, 'X')).toEqual([0]);
  });
});

describe('同级排序', () => {
  it('认得出兄弟', () => {
    expect(isSibling([0], [1])).toBe(true);
    expect(isSibling([0, 1], [0, 2])).toBe(true);
    expect(isSibling([0], [0, 1])).toBe(false);
    expect(isSibling([], [0])).toBe(false);
    expect(isSibling([0], [])).toBe(false);
  });

  it('往前插', () => {
    const next = moveSibling(tree, [2], [0], 'before');
    expect(next?.children?.map((c) => c.name)).toEqual(['C', 'A', 'B']);
  });

  it('往后插', () => {
    const next = moveSibling(tree, [0], [2], 'after');
    expect(next?.children?.map((c) => c.name)).toEqual(['B', 'C', 'A']);
  });

  it('插到中间节点的前面', () => {
    const next = moveSibling(tree, [2], [1], 'before');
    expect(next?.children?.map((c) => c.name)).toEqual(['A', 'C', 'B']);
  });

  it('相邻互换', () => {
    const next = moveSibling(tree, [0], [1], 'after');
    expect(next?.children?.map((c) => c.name)).toEqual(['B', 'A', 'C']);
  });

  it('跨父节点不行 —— 那是「成为子节点」的事', () => {
    expect(moveSibling(tree, [0], [0, 0], 'before')).toBeNull();
  });

  it('自己和自己不动', () => {
    expect(moveSibling(tree, [1], [1], 'before')).toBeNull();
  });

  it('深层同样适用', () => {
    const next = moveSibling(tree, [0, 1], [0, 0], 'before');
    expect(next?.children?.[0].children?.map((c) => c.name)).toEqual(['A2', 'A1']);
  });
});

describe('折叠', () => {
  it('收起的子树不占位置', () => {
    const open = layout(tree);
    const folded = layout(tree, { isCollapsed: (p) => p.length === 1 && p[0] === 0 });
    expect(folded.nodes.length).toBeLessThan(open.nodes.length);
    // A 的两个孩子没了
    expect(folded.nodes.some((n) => n.path.join('.') === '0.0')).toBe(false);
    // 别的分支还在
    expect(folded.nodes.some((n) => n.path.join('.') === '1')).toBe(true);
  });

  it('收起后整张图更矮', () => {
    const open = layout(tree);
    const folded = layout(tree, { isCollapsed: (p) => p.length === 0 });
    expect(folded.height).toBeLessThan(open.height);
    expect(folded.nodes).toHaveLength(1);
  });

  it('hasChildren 判断对不对', () => {
    expect(hasChildren(tree, [0])).toBe(true);
    expect(hasChildren(tree, [0, 0])).toBe(false);
    expect(hasChildren(tree, [])).toBe(true);
  });
});
