/**
 * 思维导图的树操作。
 *
 * 节点用「从根往下的下标路径」定位（根是 `[]`，第一个子节点是 `[0]`）——
 * 比给每个节点塞 id 简单，而且布局算出来的坐标本来就带路径。
 */

import type { TreeNode } from './layout';

export type Path = number[];

export function cloneTree(root: TreeNode): TreeNode {
  return {
    name: root.name,
    ...(root.children && root.children.length > 0
      ? { children: root.children.map(cloneTree) }
      : {}),
  };
}

export function nodeAt(root: TreeNode, path: Path): TreeNode | null {
  let cur: TreeNode = root;
  for (const i of path) {
    const next = cur.children?.[i];
    if (!next) return null;
    cur = next;
  }
  return cur;
}

export function pathKey(path: Path): string {
  return path.join('.');
}

/** 按名字找路径 —— 笔记上记的是名字，点它要能定位回导图 */
export function findPathByName(root: TreeNode, name: string): Path | null {
  const walk = (node: TreeNode, path: Path): Path | null => {
    if (node.name === name) return path;
    for (let i = 0; i < (node.children?.length ?? 0); i++) {
      const hit = walk(node.children![i], [...path, i]);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root, []);
}

export function isPrefix(prefix: Path, path: Path): boolean {
  if (prefix.length > path.length) return false;
  return prefix.every((v, i) => path[i] === v);
}

/** 改名 */
export function renameNode(root: TreeNode, path: Path, name: string): TreeNode {
  const next = cloneTree(root);
  const node = nodeAt(next, path);
  if (node) node.name = name;
  return next;
}

/** 加个子节点，返回新树与新节点路径 */
export function addChild(
  root: TreeNode,
  path: Path,
  name = '新节点',
): { tree: TreeNode; path: Path } {
  const tree = cloneTree(root);
  const node = nodeAt(tree, path);
  if (!node) return { tree, path };
  node.children = [...(node.children ?? []), { name }];
  return { tree, path: [...path, node.children.length - 1] };
}

/** 删掉一个节点连同它的子树；根删不掉 */
export function removeNode(root: TreeNode, path: Path): TreeNode | null {
  if (path.length === 0) return null;

  const tree = cloneTree(root);
  const parentPath = path.slice(0, -1);
  const index = path[path.length - 1];
  const parent = nodeAt(tree, parentPath);
  if (!parent?.children || !parent.children[index]) return null;

  parent.children.splice(index, 1);
  if (parent.children.length === 0) delete parent.children;
  return tree;
}

/**
 * 把一个节点挂到另一个节点下面。
 *
 * 拖拽编辑的核心。会拒绝两种非法操作：
 * 根节点不能移动；不能把节点拖进它自己的子树（会成环）。
 */
export function moveNode(
  root: TreeNode,
  from: Path,
  toParent: Path,
): TreeNode | null {
  if (from.length === 0) return null;
  // 拖到自己或自己的后代里 —— 会成环
  if (isPrefix(from, toParent)) return null;

  const tree = cloneTree(root);
  const moving = nodeAt(tree, from);
  if (!moving) return null;

  // 先摘下来
  const parent = nodeAt(tree, from.slice(0, -1));
  if (!parent?.children) return null;
  parent.children.splice(from[from.length - 1], 1);
  if (parent.children.length === 0) delete parent.children;

  // 摘下之后目标路径可能往前挪了一位 —— 按同一层「被删的下标在目标之前」修正
  const target = nodeAt(tree, adjustAfterRemoval(toParent, from));
  if (!target) return null;

  target.children = [...(target.children ?? []), moving];
  return tree;
}

/**
 * 删掉 `removed` 之后，`path` 会变成什么。
 *
 * 只有**同一个父节点下、排在被删节点后面**的兄弟才会往前挪一位。
 * 更浅或更深、或者挂在别的分支上的路径都不受影响。
 */
export function adjustAfterRemoval(path: Path, removed: Path): Path {
  const out = [...path];
  const depth = removed.length;
  // 目标比被删的还浅 —— 它俩不可能是兄弟，不挪
  if (out.length < depth) return out;

  const sameParent = removed
    .slice(0, -1)
    .every((v, i) => out[i] === v);
  if (sameParent && removed[depth - 1] < out[depth - 1]) {
    out[depth - 1] -= 1;
  }
  return out;
}
