'use client';

import { useMemo } from 'react';

/**
 * 思维导图 —— 分层树布局。
 *
 * 叶子按顺序排 y，父节点取子节点均值居中；纵深决定列。
 * 纯 SVG，无第三方图形库。
 */

export interface TreeNode {
  name: string;
  children?: TreeNode[];
}

interface Placed {
  name: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const COL_W = 128;
const ROW_H = 30;
const PAD = 12;
const FONT = 10.5;

function textWidth(s: string, fs = FONT): number {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 255 ? fs : fs * 0.56;
  return w;
}

function heightFor(depth: number): number {
  return depth === 0 ? 28 : depth === 1 ? 24 : 22;
}

export function MindMap({
  root,
  emptyText = '还没有学习主题',
}: {
  root: TreeNode | null;
  emptyText?: string;
}) {
  const { nodes, links, width, height } = useMemo(
    () => (root ? layout(root) : { nodes: [], links: [], width: 0, height: 0 }),
    [root],
  );

  if (nodes.length === 0) {
    return (
      <div className="mm-stage" style={{ minHeight: 200, display: 'grid', placeItems: 'center' }}>
        <span style={{ color: 'var(--txt-3)', fontSize: 12 }}>{emptyText}</span>
      </div>
    );
  }

  return (
    <div className="mm-stage" style={{ minHeight: Math.min(360, height) }}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="思维导图">
        <defs>
          <linearGradient id="mmLinkGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="rgba(31,111,92,.55)" />
            <stop offset="1" stopColor="rgba(74,124,99,.4)" />
          </linearGradient>
        </defs>

        <g fill="none" stroke="url(#mmLinkGrad)" strokeWidth="1.2" opacity=".85">
          {links.map((l, i) => (
            <path key={i} d={l} />
          ))}
        </g>

        <g fontFamily='Inter,"PingFang SC","Microsoft YaHei",sans-serif'>
          {nodes.map((n) => {
            const style = styleForDepth(n.depth);
            return (
              <g key={`${n.depth}-${n.name}-${n.y}`}>
                <rect
                  x={n.x}
                  y={n.y - n.h / 2}
                  width={n.w}
                  height={n.h}
                  rx={style.r}
                  fill={style.fill}
                  stroke={style.stroke}
                />
                <text
                  x={n.x + n.w / 2}
                  y={n.y + FONT / 2 - 1}
                  textAnchor="middle"
                  fontSize={n.depth === 0 ? 11 : 10}
                  fill={style.text}
                >
                  {n.name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

function styleForDepth(depth: number) {
  if (depth === 0) {
    return {
      fill: 'rgba(31,111,92,.16)',
      stroke: 'rgba(31,111,92,.45)',
      text: '#142033',
      r: 8,
    };
  }
  if (depth === 1) {
    return {
      fill: '#FFFDF8',
      stroke: 'rgba(52,44,30,.14)',
      text: '#39465C',
      r: 7,
    };
  }
  return {
    fill: 'rgba(74,124,99,.08)',
    stroke: 'rgba(74,124,99,.25)',
    text: '#2F6B52',
    r: 6,
  };
}

function layout(root: TreeNode): {
  nodes: Placed[];
  links: string[];
  width: number;
  height: number;
} {
  const placed: Placed[] = [];
  const links: string[] = [];
  let cursorY = PAD;
  let maxDepth = 0;

  interface Node {
    node: TreeNode;
    depth: number;
    x: number;
    w: number;
    h: number;
    children: Node[];
    y: number;
  }

  const build = (node: TreeNode, depth: number): Node => {
    maxDepth = Math.max(maxDepth, depth);
    const w = Math.max(56, textWidth(node.name) + 18);
    const h = heightFor(depth);
    const children = (node.children ?? []).map((c) => build(c, depth + 1));
    return { node, depth, x: PAD + depth * COL_W, w, h, children, y: 0 };
  };

  const tree = build(root, 0);

  // 叶子依次排 y，父节点取子节点均值
  const assign = (n: Node) => {
    if (n.children.length === 0) {
      n.y = cursorY + ROW_H / 2;
      cursorY += ROW_H;
      return n.y;
    }
    const ys = n.children.map(assign);
    n.y = (ys[0] + ys[ys.length - 1]) / 2;
    return n.y;
  };
  assign(tree);

  const emit = (n: Node) => {
    placed.push({ name: n.node.name, depth: n.depth, x: n.x, y: n.y, w: n.w, h: n.h });
    for (const c of n.children) {
      const x1 = n.x + n.w;
      const y1 = n.y;
      const x2 = c.x;
      const y2 = c.y;
      const mx = (x1 + x2) / 2;
      links.push(`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`);
      emit(c);
    }
  };
  emit(tree);

  const width = PAD * 2 + (maxDepth + 1) * COL_W;
  const height = Math.max(120, cursorY + PAD);

  return { nodes: placed, links, width, height };
}

/** 把树渲染成缩进文本 —— 方便复制给 AI 或贴到别处 */
export function treeToText(root: TreeNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const head = `${pad}${root.name}`;
  if (!root.children || root.children.length === 0) return head;
  return [head, ...root.children.map((c) => treeToText(c, indent + 1))].join('\n');
}