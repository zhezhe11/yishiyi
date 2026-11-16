/**
 * 思维导图的树布局。
 *
 * 叶子按顺序排 y，父节点取子节点均值居中；纵深决定列。
 * 纯计算，不碰 DOM —— 展示组件与编辑器共用同一套坐标。
 */

export interface TreeNode {
  name: string;
  children?: TreeNode[];
}

export interface Placed {
  name: string;
  /** 从根到这里的下标路径，如 [0, 2] */
  path: number[];
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutResult {
  nodes: Placed[];
  links: string[];
  /** 父 → 子的连线端点，编辑器拖拽时用来判断落点 */
  width: number;
  height: number;
}

export const COL_W = 128;
export const ROW_H = 30;
export const PAD = 12;
export const FONT = 10.5;

export function textWidth(s: string, fs = FONT): number {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 255 ? fs : fs * 0.56;
  return w;
}

export function heightFor(depth: number): number {
  return depth === 0 ? 28 : depth === 1 ? 24 : 22;
}

interface Node {
  node: TreeNode;
  path: number[];
  depth: number;
  x: number;
  w: number;
  h: number;
  children: Node[];
  y: number;
}

export interface LayoutOptions {
  /** 这个节点的子树是否收起 —— 收起后按叶子排，不占垂直空间 */
  isCollapsed?: (path: number[]) => boolean;
}

export function layout(root: TreeNode, opts: LayoutOptions = {}): LayoutResult {
  const placed: Placed[] = [];
  const links: string[] = [];
  let cursorY = PAD;
  let maxDepth = 0;

  const build = (node: TreeNode, depth: number, path: number[]): Node => {
    maxDepth = Math.max(maxDepth, depth);
    const w = Math.max(56, textWidth(node.name) + 18);
    const h = heightFor(depth);
    const hidden = opts.isCollapsed?.(path) === true;
    const children = hidden
      ? []
      : (node.children ?? []).map((c, i) => build(c, depth + 1, [...path, i]));
    return { node, path, depth, x: PAD + depth * COL_W, w, h, children, y: 0 };
  };

  const tree = build(root, 0, []);

  const assign = (n: Node): number => {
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
    placed.push({
      name: n.node.name,
      path: n.path,
      depth: n.depth,
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
    });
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
