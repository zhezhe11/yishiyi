'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { layout, type TreeNode } from '@/lib/mindmap/layout';
import {
  addChild,
  hasChildren,
  isPrefix,
  isSibling,
  moveNode,
  moveSibling,
  nodeAt,
  pathKey,
  removeNode,
  renameNode,
  type Path,
} from '@/lib/mindmap/tree';
import { fitView, zoomAt, zoomTo, type View } from '@/lib/mindmap/view';
import { noteLabel, type NodeNote } from '@/lib/mindmap/note-label';

/**
 * 可编辑的思维导图。
 *
 * 画布可缩放平移；拖到另一个节点上 = 成为它的子节点；拖到同一层的兄弟上 =
 * 插到它前面/后面（看落在上半还是下半）；拖到空白处 = 挂回根上。
 * 双击改名；右侧小圆点是折叠子树。
 */

const FONT = 10.5;
const STAGE_H = 340;

interface Hover {
  path: Path;
  /** 同一层的兄弟 —— 按落点在上下半区决定插前还是插后 */
  sibling: boolean;
  before: boolean;
}

export function MindMapEditor({
  root,
  onChange,
  selectedPath,
  onSelect,
  emptyText = '还没有内容',
  notesOf,
  onOpenNote,
}: {
  root: TreeNode | null;
  onChange: (next: TreeNode) => void;
  /** 选中的节点 —— 传了就是受控，笔记那边要靠它联动 */
  selectedPath?: Path | null;
  onSelect?: (path: Path | null) => void;
  emptyText?: string;
  /** 这个节点下挂着的笔记 —— 节点下面显示标题，点了跳到那条笔记 */
  notesOf?: (nodeName: string) => NodeNote[];
  onOpenNote?: (id: string) => void;
}) {
  const [innerSelected, setInnerSelected] = useState<Path | null>(null);
  const selected = selectedPath !== undefined ? selectedPath : innerSelected;
  const select = (p: Path | null) => {
    setInnerSelected(p);
    onSelect?.(p);
  };

  const [dragFrom, setDragFrom] = useState<Path | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [editing, setEditing] = useState<{ path: Path; value: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const [view, setView] = useState<View | null>(null);
  const [panning, setPanning] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<{ x: number; y: number; path: Path } | null>(null);
  const movedRef = useRef(false);
  const panRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const dragFromRef = useRef<Path | null>(null);

  // 收起标记按路径存，树的增删会让某些路径失效 —— 渲染时过滤掉，不改 state
  const activeCollapsed = useMemo(() => {
    if (!root) return new Set<string>();
    const out = new Set<string>();
    for (const k of collapsed) {
      const p = k === '' ? [] : k.split('.').map(Number);
      if (hasChildren(root, p)) out.add(k);
    }
    return out;
  }, [root, collapsed]);

  const model = useMemo(
    () =>
      root
        ? layout(root, { isCollapsed: (p) => activeCollapsed.has(pathKey(p)) })
        : null,
    [root, activeCollapsed],
  );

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

  function setDragging(path: Path | null) {
    dragFromRef.current = path;
    setDragFrom(path);
  }

  function hitTest(clientX: number, clientY: number): { hover: Hover | null; inside: boolean } {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const holder = el?.closest?.('[data-path]') as HTMLElement | null;
    const raw = holder?.getAttribute('data-path');

    const stage = stageRef.current?.getBoundingClientRect();
    const inside =
      !!stage &&
      clientX >= stage.left &&
      clientX <= stage.right &&
      clientY >= stage.top &&
      clientY <= stage.bottom;

    if (raw == null) return { hover: null, inside };

    const path: Path = raw === '' ? [] : raw.split('.').map(Number);
    const from = dragFromRef.current;
    if (from && isSibling(from, path) && pathKey(from) !== pathKey(path)) {
      const r = holder!.getBoundingClientRect();
      return { hover: { path, sibling: true, before: clientY < r.top + r.height / 2 }, inside };
    }
    return { hover: { path, sibling: false, before: false }, inside };
  }

  function commitDrop(target: Hover | null, inside: boolean) {
    const from = dragFromRef.current;
    setDragging(null);
    setHover(null);
    if (!from) return;

    // 拖到同一层兄弟上 → 排序
    if (target?.sibling) {
      const next = moveSibling(root!, from, target.path, target.before ? 'before' : 'after');
      if (next) onChange(next);
      return;
    }

    // 拖到别的节点上 → 成为它的子节点；拖到空白处 → 挂回根上
    const to = target?.path ?? (inside ? [] : null);
    if (!to) return;
    if (pathKey(from) === pathKey(to)) return;
    if (isPrefix(from, to)) return; // 拖进自己的子树会成环

    const next = moveNode(root!, from, to);
    if (next) {
      onChange(next);
      select(to);
    }
  }

  function toggleCollapse(path: Path) {
    const k = pathKey(path);
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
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
            : '拖到别的节点上成为子节点；拖到同层节点上排序；拖到空白处挂回根上'}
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
              // 新节点要在眼前 —— 父节点收着的话先展开
              setCollapsed((prev) => {
                if (!prev.has(pathKey(selected))) return prev;
                const next = new Set(prev);
                next.delete(pathKey(selected));
                return next;
              });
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
              setView({ k: v.k, x: p.vx + (e.clientX - p.x), y: p.vy + (e.clientY - p.y) });
              return;
            }

            const s = startRef.current;
            if (!s) return;

            if (!movedRef.current) {
              if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
              movedRef.current = true;
              setDragging(s.path);
            }
            setHover(hitTest(e.clientX, e.clientY).hover);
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
              commitDrop(hit.hover, hit.inside);
            }
          }}
          onPointerLeave={() => {
            if (movedRef.current) setHover(null);
          }}
        >
          <defs>
            <linearGradient id="mmLinkGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="rgba(95,199,167,.55)" />
              <stop offset="1" stopColor="rgba(74,124,99,.4)" />
            </linearGradient>
          </defs>

          <g transform={`translate(${v.x} ${v.y}) scale(${v.k})`}>
            <g fill="none" stroke="url(#mmLinkGrad)" strokeWidth="1.2" opacity=".85">
              {links.map((l, i) => (
                <path key={i} d={l} />
              ))}
            </g>

            {/* 排序落点：一条横线 */}
            {hover?.sibling
              ? (() => {
                  const t = nodes.find((n) => pathKey(n.path) === pathKey(hover.path));
                  if (!t) return null;
                  const y = hover.before ? t.y - t.h / 2 - 4 : t.y + t.h / 2 + 4;
                  return (
                    <line
                      x1={t.x}
                      y1={y}
                      x2={t.x + t.w}
                      y2={y}
                      stroke="rgba(176,124,36,.95)"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  );
                })()
              : null}

            <g fontFamily='Inter,"PingFang SC","Microsoft YaHei",sans-serif'>
              {nodes.map((n) => {
                const depthStyle = styleForDepth(n.depth);
                const isSelected = selected && pathKey(selected) === pathKey(n.path);
                const isDragFrom = dragFrom && pathKey(dragFrom) === pathKey(n.path);
                const isDragOver =
                  hover && !hover.sibling && pathKey(hover.path) === pathKey(n.path);
                const isEditing = editing && pathKey(editing.path) === pathKey(n.path);

                const node = nodeAt(root, n.path);
                const childCount = node?.children?.length ?? 0;
                const isCollapsed = activeCollapsed.has(pathKey(n.path));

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
                            ? 'rgba(95,199,167,.9)'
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

                    {/* 折叠按钮：有子节点才出现，收起后显示数量 */}
                    {childCount > 0 ? (
                      <g
                        transform={`translate(${n.x + n.w + 9} ${n.y})`}
                        style={{ cursor: 'pointer' }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCollapse(n.path);
                        }}
                      >
                        <circle
                          r={7}
                          fill="#121715"
                          stroke={isCollapsed ? 'rgba(95,199,167,.55)' : 'rgba(95,199,167,.28)'}
                        />
                        <text
                          y={3}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontFamily="var(--mono)"
                          fill="#5FC7A7"
                          pointerEvents="none"
                        >
                          {isCollapsed ? childCount : '−'}
                        </text>
                      </g>
                    ) : null}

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
                            border: '1px solid rgba(95,199,167,.7)',
                            borderRadius: depthStyle.r,
                            padding: '0 6px',
                            fontFamily: 'inherit',
                            fontSize: n.depth === 0 ? 11 : 10,
                            textAlign: 'center',
                            outline: 'none',
                            background: '#121715',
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

                    {(() => {
                      const notes = notesOf?.(n.name) ?? [];
                      if (notes.length === 0 || isEditing) return null;
                      return (
                        <text
                          x={n.x + n.w / 2}
                          y={n.y + n.h / 2 + 12}
                          textAnchor="middle"
                          fontSize={9}
                          fill="#5FB8E8"
                          style={{ cursor: 'pointer', userSelect: 'none' }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenNote?.(notes[0].id);
                          }}
                        >
                          {noteLabel(notes)}
                        </text>
                      );
                    })()}
                  </g>
                );
              })}
            </g>
          </g>
        </svg>
      </div>

      {dragFrom ? (
        <div className="mm-hint">
          放到别的节点上 → 成为子节点；放到同层节点上 → 排序；放到空白处 → 挂回根上
        </div>
      ) : null}
    </div>
  );
}

function styleForDepth(depth: number) {
  if (depth === 0) {
    return { fill: 'rgba(95,199,167,.16)', stroke: 'rgba(95,199,167,.45)', text: '#E7ECE8', r: 8 };
  }
  if (depth === 1) {
    return { fill: '#121715', stroke: 'rgba(203,224,214,.14)', text: '#A6B1AB', r: 7 };
  }
  return { fill: 'rgba(95,199,167,.08)', stroke: 'rgba(95,199,167,.25)', text: '#8BDCC1', r: 6 };
}
