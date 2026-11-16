'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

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
import { fitView, zoomAt, zoomTo, type View } from '@/lib/mindmap/view';

/**
 * 可编辑的思维导图。
 *
 * 画布可缩放平移 —— 节点多了不至于缩成一团看不清。
 * 拖一个节点到另一个节点上 = 变成它的子节点；拖到空白处 = 挂回根上；
 * 双击改名；选中后用顶部工具栏加/删。
 */

const FONT = 10.5;
const STAGE_H = 340;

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

  const [view, setView] = useState<View | null>(null);
  const [panning, setPanning] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<{ x: number; y: number; path: Path } | null>(null);
  const movedRef = useRef(false);
  const panRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const model = useMemo(() => (root ? layout(root) : null), [root]);

  /* 首次有内容时把整张图适配进画布 */
  useEffect(() => {
    if (!model || !stageRef.current) return;
    const r = stageRef.current.getBoundingClientRect();
    setView((v) => v ?? fitView(r.width, r.height, model.width, model.height));
  }, [model]);

  /* 滚轮缩放（要非 passive 才能拦下页面滚动） */
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) =>
        v ? zoomAt(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)) : v,
      );
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [model]);

  if (!root || !model) {
    return (
      <div className="mm-stage" style={{ minHeight: 200, display: 'grid', placeItems: 'center' }}>
        <button className="btn btn-sm" onClick={() => onChange({ name: '书名' })}>
          新建导图
        </button>
        <span style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 8 }}>{emptyText}</span>
      </div>
    );
  }

  const { nodes, links, width, height } = model;
  const selectedNode = selected ? nodeAt(root, selected) : null;
  const v = view ?? { k: 1, x: 0, y: 0 };

  function hitTest(clientX: number, clientY: number): { path: Path | null; inside: boolean } {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const holder = el?.closest?.('[data-path]') as HTMLElement | null;
    const raw = holder?.getAttribute('data-path');

    const stage = stageRef.current?.getBoundingClientRect();
    const inside = !!stage && clientX >= stage.left && clientX <= stage.right &&
      clientY >= stage.top && clientY <= stage.bottom;

    return { path: raw == null ? null : raw === '' ? [] : raw.split('.').map(Number), inside };
  }

  function commitDrop(target: Path | null, inside: boolean) {
    const from = dragFrom;
    setDragFrom(null);
    setDragOver(null);
    if (!from) return;

    // 拖到空白处 = 挂回根上（只认画布内的松手，画布外算放弃）
    const to = target ?? (inside ? [] : null);
    if (!to) return;
    if (pathKey(from) === pathKey(to)) return;
    // 拖进自己的子树会成环
    if (isPrefix(from, to)) return;

    const next = moveNode(root!, from, to);
    if (next) {
      onChange(next);
      select(to);
    }
  }

  function zoomButton(factor: number) {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView((cur) => (cur ? zoomTo(cur, r.width / 2, r.height / 2, cur.k * factor) : cur));
  }

  function fit() {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView(fitView(r.width, r.height, width, height));
  }

  return (
    <div className="mm-editor">
      <div className="mm-toolbar">
        <span className="mm-tip">
          {selectedNode
            ? `选中：${selectedNode.name}`
            : '点一个节点选中；拖到另一个节点上就是它的子节点，拖到空白处挂回根上'}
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
          <span className="mm-zoom">
            <button className="mm-zoom-btn" onClick={() => zoomButton(1 / 1.25)} aria-label="缩小">
              −
            </button>
            <span className="mm-zoom-val">{Math.round(v.k * 100)}%</span>
            <button className="mm-zoom-btn" onClick={() => zoomButton(1.25)} aria-label="放大">
              ＋
            </button>
            <button className="mm-zoom-btn wide" onClick={fit}>
              适应
            </button>
          </span>
        </div>
      </div>

      <div
        ref={stageRef}
        className="mm-canvas"
        style={{ height: STAGE_H }}
        data-panning={panning ? '1' : undefined}
      >
        <svg
          width="100%"
          height="100%"
          role="img"
          aria-label="思维导图（可拖拽编辑）"
          style={{ display: 'block', touchAction: 'none' }}
          onPointerDown={(e) => {
            // 点在节点上由节点自己处理；其余位置开始平移
            if ((e.target as Element).closest?.('[data-path]')) return;
            panRef.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y };
            setPanning(true);
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* 合成事件会抛，没捕获也能靠 move/up 走完 */
            }
          }}
          onPointerMove={(e) => {
            const p = panRef.current;
            if (p) {
              setView({
                k: v.k,
                x: p.vx + (e.clientX - p.x),
                y: p.vy + (e.clientY - p.y),
              });
              return;
            }

            const s = startRef.current;
            if (!s) return;

            if (!movedRef.current) {
              if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
              movedRef.current = true;
              setDragFrom(s.path);
            }
            setDragOver(hitTest(e.clientX, e.clientY).path);
          }}
          onPointerUp={(e) => {
            if (panRef.current) {
              panRef.current = null;
              setPanning(false);
              return;
            }

            const wasDragging = movedRef.current;
            startRef.current = null;
            movedRef.current = false;
            if (wasDragging) {
              const hit = hitTest(e.clientX, e.clientY);
              commitDrop(hit.path, hit.inside);
            }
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

          <g transform={`translate(${v.x} ${v.y}) scale(${v.k})`}>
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
                            const val = e.currentTarget.value.trim();
                            if (val) onChange(renameNode(root, n.path, val));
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
          </g>
        </svg>
      </div>

      {dragFrom ? (
        <div className="mm-hint">
          松手放到另一个节点上 → 成为它的子节点；放到空白处 → 挂回根上
        </div>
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
