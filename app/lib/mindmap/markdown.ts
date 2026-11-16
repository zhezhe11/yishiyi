/**
 * 思维导图 ⇄ Markdown。
 *
 * 认两种写法：
 *   ① 标题 + 列表（最常见）
 *        # 书名
 *        ## 第一章
 *        - 要点
 *   ② 纯缩进列表
 *        - 书名
 *          - 第一章
 *
 * 反过来导出用 ①的简化版：一级根 + 缩进列表，本身也是合法的 Markdown。
 */

import type { TreeNode } from './layout';

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const LIST = /^(\s*)(?:[-*+]|\d+[.)])\s+(.+?)\s*$/;

interface Leveled {
  level: number;
  node: TreeNode;
}

export function parseMarkdownTree(md: string): TreeNode | null {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const headingMode = lines.some((l) => HEADING.test(l));

  // 没有标题时，列表先挂到一个虚拟根上，最后再决定谁是根
  const virtualRoot: TreeNode = { name: '', children: [] };
  const headings: Leveled[] = headingMode
    ? []
    : [{ level: 0, node: virtualRoot }];
  let listStack: Array<{ indent: number; node: TreeNode }> = [
    { indent: -1, node: headings[0]?.node ?? virtualRoot },
  ];
  let root: TreeNode | null = null;
  let inFence = false;

  for (const raw of lines) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const line = raw.replace(/\t/g, '  ');
    if (!line.trim()) continue;

    const h = line.match(HEADING);
    if (h) {
      const level = h[1].length;
      const node: TreeNode = { name: clean(h[2]) };
      if (!node.name) continue;

      while (headings.length > 0 && headings[headings.length - 1].level >= level) {
        headings.pop();
      }

      const parent = headings[headings.length - 1]?.node;
      if (parent) {
        parent.children = [...(parent.children ?? []), node];
      } else if (!root) {
        root = node;
      } else {
        // 第二个一级标题 —— 挂在根下面，不丢内容
        root.children = [...(root.children ?? []), node];
      }

      headings.push({ level, node });
      listStack = [{ indent: -1, node }];
      continue;
    }

    const l = line.match(LIST);
    if (l) {
      const indent = l[1].length;
      const name = clean(l[2]);
      if (!name) continue;
      const node: TreeNode = { name };

      while (listStack.length > 0 && listStack[listStack.length - 1].indent >= indent) {
        listStack.pop();
      }

      const parent = listStack[listStack.length - 1]?.node ?? virtualRoot;
      parent.children = [...(parent.children ?? []), node];
      listStack.push({ indent, node });
    }
    // 普通段落忽略 —— 导图里只有标题和列表才有层级意义
  }

  if (headingMode) return root;

  const top = virtualRoot.children ?? [];
  if (top.length === 0) return null;
  if (top.length === 1) return top[0];
  return { name: '导图', children: top };
}

function clean(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接只留文字
    .replace(/[*_`]/g, '')
    .trim()
    .slice(0, 60);
}

/** 树 → Markdown（缩进列表，2 空格一层） */
export function treeToMarkdown(root: TreeNode | null, indent = 0): string {
  if (!root) return '';
  const pad = '  '.repeat(indent);
  const head = `${pad}- ${root.name}`;
  const kids = (root.children ?? []).map((c) => treeToMarkdown(c, indent + 1)).filter(Boolean);
  return [head, ...kids].join('\n');
}

export function countNodes(root: TreeNode | null): number {
  if (!root) return 0;
  return 1 + (root.children ?? []).reduce((n, c) => n + countNodes(c), 0);
}
