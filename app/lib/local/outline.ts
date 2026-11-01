/**
 * 大纲 ⇄ 树。
 *
 * 思维导图不做拖拽编辑器 —— 拖拽在触屏上难用，在窄弹窗里更难受。
 * 用缩进大纲：每一行一个节点，缩进就是层级。
 * 这不是妥协：大纲本身就是导图的文本形态，写完能直接复制给 AI。
 */

export interface OutlineNode {
  name: string;
  children?: OutlineNode[];
}

interface Row {
  indent: number;
  name: string;
}

function toRows(text: string): Row[] {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return null;
      return {
        indent: line.length - line.trimStart().length,
        // 允许「- 」「* 」「1. 」这类列表前缀
        name: trimmed.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''),
      };
    })
    .filter((r): r is Row => r !== null);
}

export function parseOutline(text: string): OutlineNode | null {
  const rows = toRows(text);
  if (rows.length === 0) return null;

  const root: OutlineNode = { name: rows[0].name, children: [] };
  const stack: { node: OutlineNode; indent: number }[] = [
    { node: root, indent: rows[0].indent },
  ];

  for (const row of rows.slice(1)) {
    const node: OutlineNode = { name: row.name, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].indent >= row.indent) stack.pop();
    stack[stack.length - 1].node.children!.push(node);
    stack.push({ node, indent: row.indent });
  }

  return prune(root);
}

/** 空 children 会让导图上多出空白节点，落库前清掉 */
function prune(node: OutlineNode): OutlineNode {
  const children = (node.children ?? []).map(prune);
  return children.length > 0 ? { name: node.name, children } : { name: node.name };
}

export function outlineFromTree(node: OutlineNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  if (!node.children || node.children.length === 0) return `${pad}${node.name}`;
  return [
    `${pad}${node.name}`,
    ...node.children.map((c) => outlineFromTree(c, indent + 1)),
  ].join('\n');
}

export function countNodes(node: OutlineNode): number {
  return 1 + (node.children ?? []).reduce((n, c) => n + countNodes(c), 0);
}