'use client';

import { useMemo, useRef, useState } from 'react';

import { layout, type TreeNode } from '@/lib/mindmap/layout';
import {
  addChild,
  isPrefix,
  moveNode,
  nodeAt,
  pathKey,
  removeNode,
  renameNode,
  type Path,
} from '@/lib/mindmap/tree';

/**
 * 可编辑的思维导图。
 *
 * 直接把节点拖到另一个节点上 = 变成它的子节点；双击改名；选中后用顶部工具栏加/删。
 * 没有缩进文本框 —— 在图上直接动手，比先在脑子里换算层级再敲空格直观。
 */

const FONT = 10.5;

export function MindMapEditor({
  root,
  onChange,
  selectedPath,
  onSelect,
  emptyText = '还没有内容',
}: {
  root: TreeNode | null;
  onChange: (next: TreeNode) => void;
  /** 选中的节点 —— 传了就是受控，笔记那边要靠它联动 */
  selectedPath?: Path | null;
  onSelect?: (path: Path | null) => void;
  emptyText?: string;
}) {
  const [innerSelected, setInnerSelected] = useState<Path | null>(null);
  const selected = selectedPath !== undefined ? selectedPath : innerSelected;
  const select = (p: Path | null) => {
    setInnerSelected(p);
    onSelect?.(p);
  };
  const [dragFrom, setDragFrom] = useState<Path | null>(null);
  const [dragOver, setDragOver] = useState<Path | null>(null);
  const [editing, setEditing] = useState<{ path: Path; value: string } | null>(null);

  const startRef = useRef<{ x: number; y: number; path: Path } | null>(null);
  const movedRef = useRef(false);

  const model = useMemo(() => (root ? layout(root) : null), [root]);

  if (!root || !model) {
    return (
      <div className="mm-stage" style={{ minHeight: 200, display: 'grid', placeItems: 'center' }}>
        <button
          className="btn btn-sm"
          onClick={() => onChange({ name: '书名' })}
        >
          新建导图
        </button>
        <span style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 8 }}>{emptyText}</span>
      </div>
    );
  }

  const { nodes, links, width, height } = model;
  const selectedNode = selected ? nodeAt(root, selected) : null;

  function hitTest(clientX: number, clientY: number): Path | null {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const holder = el?.closest?.('[data-path]') as HTMLElement | null;
    const raw = holder?.getAttribute('data-path');
    if (raw === null || raw === undefined) return null;
    return raw === '' ? [] : raw.split('.').map(Number);
  }

  function commitDrop(target: Path | null) {
    const from = dragFrom;
    setDragFrom(null);
    setDragOver(null);
    if (!from || !target) return;
    if (pathKey(from) === pathKey(target)) return;
    // 拖进自己的子树里会成环
    if (isPrefix(from, target)) return;

    const next = moveNode(root!, from, target);
    if (next) {
      onChange(next);
      select(target);
    }
  }

  return (
    <div className="mm-editor">
      <div className="mm-toolbar">
        <span className="mm-tip">
          {selectedNode ? `选中：${selectedNode.name}` : '点一个节点选中，拖到另一个节点上就是它的子节点'}
        </span>
        <div className="mm-actions">
          <button
            className="btn btn-sm"
            disabled={!selectedNode}
            onClick={() => {
              if (!selected) return;
              const { tree, path } = addChild(root, selected);
              onChange(tree);
              select(path);
              setEditing({ path, value: '新节点' });
            }}
          >
            ＋ 子节点
          </button>
          <button
            className="btn btn-sm"
            disabled={!selectedNode}
            onClick={() => {
              if (!selected || !selectedNode) return;
              setEditing({ path: selected, value: selectedNode.name });
            }}
          >
            改名
          </button>
          <button
            className="btn btn-sm"
            disabled={!selected || selected.length === 0}
            onClick={() => {
              if (!selected) return;
              const next = removeNode(root, selected);
              if (next) {
                onChange(next);
                select(null);
              }
            }}
          >
            删除
          </button>
        </div>
      </div>

      <div className="mm-stage" style={{ minHeight: Math.min(380, height + 20) }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="思维导图（可拖拽编辑）"
          onPointerMove={(e) => {
            const s = startRef.current;
            if (!s) return;
            if (!movedRef.current) {
              const dx = e.clientX - s.x;
              const dy = e.clientY - s.y;
              if (Math.hypot(dx, dy) < 6) return;
              movedRef.current = true;
              setDragFrom(s.path);
            }
            setDragOver(hitTest(e.clientX, e.clientY));
          }}
          onPointerUp={(e) => {
            const wasDragging = movedRef.current;
            startRef.current = null;
            movedRef.current = false;
            if (wasDragging) commitDrop(hitTest(e.clientX, e.clientY));
          }}
          onPointerLeave={() => {
            if (movedRef.current) setDragOver(null);
          }}
        >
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
              const depthStyle = styleForDepth(n.depth);
              const isSelected = selected && pathKey(selected) === pathKey(n.path);
              const isDragFrom = dragFrom && pathKey(dragFrom) === pathKey(n.path);
              const isDragOver = dragOver && pathKey(dragOver) === pathKey(n.path);
              const isEditing = editing && pathKey(editing.path) === pathKey(n.path);

              return (
                <g key={pathKey(n.path) || 'root'}>
                  <rect
                    data-path={pathKey(n.path)}
                    x={n.x}
                    y={n.y - n.h / 2}
                    width={n.w}
                    height={n.h}
                    rx={depthStyle.r}
                    fill={isDragOver ? 'rgba(176,124,36,.18)' : depthStyle.fill}
                    stroke={
                      isDragOver
                        ? 'rgba(176,124,36,.85)'
                        : isSelected
                          ? 'rgba(31,111,92,.9)'
                          : depthStyle.stroke
                    }
                    strokeWidth={isSelected || isDragOver ? 1.8 : 1}
                    opacity={isDragFrom ? 0.45 : 1}
                    style={{ cursor: 'grab' }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      startRef.current = { x: e.clientX, y: e.clientY, path: n.path };
                      movedRef.current = false;
                      select(n.path);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditing({ path: n.path, value: n.name });
                    }}
                  />

                  {isEditing ? (
                    <foreignObject
                      x={n.x}
                      y={n.y - n.h / 2}
                      width={Math.max(120, n.w)}
                      height={n.h + 2}
                    >
                      <input
                        autoFocus
                        defaultValue={editing.value}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={(e) => {
                          const v = e.currentTarget.value.trim();
                          if (v) onChange(renameNode(root, n.path, v));
                          setEditing(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                        style={{
                          width: '100%',
                          height: '100%',
                          boxSizing: 'border-box',
                          border: '1px solid rgba(31,111,92,.7)',
                          borderRadius: depthStyle.r,
                          padding: '0 6px',
                          fontFamily: 'inherit',
                          fontSize: n.depth === 0 ? 11 : 10,
                          textAlign: 'center',
                          outline: 'none',
                          background: '#FFFDF8',
                        }}
                      />
                    </foreignObject>
                  ) : (
                    <text
                      x={n.x + n.w / 2}
                      y={n.y + FONT / 2 - 1}
                      textAnchor="middle"
                      fontSize={n.depth === 0 ? 11 : 10}
                      fill={depthStyle.text}
                      pointerEvents="none"
                      opacity={isDragFrom ? 0.45 : 1}
                      style={{ userSelect: 'none' }}
                    >
                      {n.name}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {dragFrom ? (
        <div className="mm-hint">松手放到目标节点上，它就成为那个节点的子节点</div>
      ) : null}
    </div>
  );
}

function styleForDepth(depth: number) {
  if (depth === 0) {
    return { fill: 'rgba(31,111,92,.16)', stroke: 'rgba(31,111,92,.45)', text: '#142033', r: 8 };
  }
  if (depth === 1) {
    return { fill: '#FFFDF8', stroke: 'rgba(52,44,30,.14)', text: '#39465C', r: 7 };
  }
  return { fill: 'rgba(74,124,99,.08)', stroke: 'rgba(74,124,99,.25)', text: '#2F6B52', r: 6 };
}
