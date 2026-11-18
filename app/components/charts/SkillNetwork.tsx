'use client';

import { useMemo, useState } from 'react';

/**
 * 技能迁移关系网络图。
 *
 * 没有引 d3 —— 节点几十个，一个确定性的力导向布局就够了：
 * 斥力（所有对）+ 弹簧（有边的对）+ 向心力，迭代固定次数。
 * 初始位置按圆周均布，所以每次渲染结果一致，不会跳。
 */

export interface SkillNode {
  id: string;
  label: string;
  /** 权重：练了多久 */
  weight: number;
  /** 1–5 熟练度 */
  level: number;
  category: string;
}

export interface SkillEdge {
  a: string;
  b: string;
  /** 关系强度 0–1 */
  weight: number;
}

interface Point {
  x: number;
  y: number;
}

const W = 720;
const H = 380;
const PAD = 46;

export function SkillNetwork({
  nodes,
  edges,
}: {
  nodes: SkillNode[];
  edges: SkillEdge[];
}) {
  const [hover, setHover] = useState<string | null>(null);

  const layout = useMemo(() => forceLayout(nodes, edges), [nodes, edges]);

  if (nodes.length === 0) {
    return (
      <div style={{ color: 'var(--txt-3)', fontSize: 13, padding: '20px 0' }}>
        还没有学到可以成网的技能。
      </div>
    );
  }

  const maxW = Math.max(1, ...nodes.map((n) => n.weight));

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="技能关系网络图"
      >
        <g stroke="rgba(203,224,214,.13)" strokeWidth="1">
          {edges.map((e, i) => {
            const pa = layout.get(e.a);
            const pb = layout.get(e.b);
            if (!pa || !pb) return null;
            const active = hover === e.a || hover === e.b;
            return (
              <line
                key={i}
                x1={pa.x}
                y1={pa.y}
                x2={pb.x}
                y2={pb.y}
                stroke={active ? 'rgba(95,199,167,.55)' : 'rgba(203,224,214,.13)'}
                strokeWidth={1 + e.weight}
              />
            );
          })}
        </g>

        {nodes.map((n) => {
          const p = layout.get(n.id);
          if (!p) return null;
          const r = 8 + Math.sqrt(n.weight / maxW) * 14;
          const on = hover === n.id;
          return (
            <g
              key={n.id}
              onMouseEnter={() => setHover(n.id)}
              onMouseLeave={() => setHover(null)}
              style={{ cursor: 'default' }}
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={r + (on ? 3 : 0)}
                fill={n.category === 'soft' ? 'rgba(201,164,100,.16)' : 'rgba(95,199,167,.16)'}
                stroke={n.category === 'soft' ? 'rgba(201,164,100,.55)' : 'rgba(95,199,167,.55)'}
                strokeWidth={1.4}
                style={{ transition: 'r .16s cubic-bezier(.22,.61,.36,1)' }}
              />
              <text
                x={p.x}
                y={p.y + 3.5}
                textAnchor="middle"
                fontSize="10"
                fill="var(--txt)"
                pointerEvents="none"
              >
                {n.label.length > 6 ? `${n.label.slice(0, 6)}…` : n.label}
              </text>
              <text
                x={p.x}
                y={p.y + r + 12}
                textAnchor="middle"
                fontSize="9"
                fill="var(--txt-3)"
                pointerEvents="none"
                opacity={on ? 1 : 0.75}
              >
                {Math.round(n.weight)} 分钟 · L{n.level}
              </text>
            </g>
          );
        })}
      </svg>

      <div style={{ display: 'flex', gap: 14, fontSize: 10.5, color: 'var(--txt-3)', marginTop: 4 }}>
        <span>圈越大 = 投入越多</span>
        <span>·</span>
        <span>连线 = 同一主题下的技能</span>
        <span>·</span>
        <span>L1–L5 熟练度</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function forceLayout(
  nodes: SkillNode[],
  edges: SkillEdge[],
): Map<string, Point> {
  const pos = new Map<string, Point>();
  const n = nodes.length;
  if (n === 0) return pos;

  const cx = W / 2;
  const cy = H / 2;
  const radius = Math.min(W, H) / 2 - PAD;

  // 圆周均布 —— 确定性起点
  nodes.forEach((node, i) => {
    const a = (i / n) * Math.PI * 2;
    pos.set(node.id, {
      x: cx + Math.cos(a) * radius * 0.7,
      y: cy + Math.sin(a) * radius * 0.7,
    });
  });

  const valid = edges.filter((e) => pos.has(e.a) && pos.has(e.b));
  const k = Math.sqrt((W * H) / Math.max(1, n)) * 0.55; // 理想距离
  const iters = 260;

  for (let step = 0; step < iters; step++) {
    const temp = 1 - step / iters; // 退火
    const disp = new Map<string, Point>();
    for (const node of nodes) disp.set(node.id, { x: 0, y: 0 });

    // 斥力
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = pos.get(nodes[i].id)!;
        const b = pos.get(nodes[j].id)!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.5) {
          dx = (i - j) * 0.5;
          dy = 0.5;
          d = Math.hypot(dx, dy);
        }
        // 只在近距离排斥：远距离继续排斥会把节点顶到画布边界，
        // 近距离不排斥又会叠在一起。
        const f = d < k ? ((k * k) / d) * 0.5 : 0;
        const ux = (dx / d) * f;
        const uy = (dy / d) * f;
        disp.get(nodes[i].id)!.x += ux;
        disp.get(nodes[i].id)!.y += uy;
        disp.get(nodes[j].id)!.x -= ux;
        disp.get(nodes[j].id)!.y -= uy;
      }
    }

    // 弹簧
    for (const e of valid) {
      const a = pos.get(e.a)!;
      const b = pos.get(e.b)!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d = Math.max(0.5, Math.hypot(dx, dy));
      const f = ((d - k * 0.6) * (0.4 + e.weight)) / d;
      const ux = dx * f;
      const uy = dy * f;
      disp.get(e.a)!.x -= ux;
      disp.get(e.a)!.y -= uy;
      disp.get(e.b)!.x += ux;
      disp.get(e.b)!.y += uy;
    }

    // 向心 + 边界
    for (const node of nodes) {
      const p = pos.get(node.id)!;
      const d = disp.get(node.id)!;
      d.x += (cx - p.x) * 0.06;
      d.y += (cy - p.y) * 0.06;

      const len = Math.hypot(d.x, d.y) || 1;
      const cap = Math.min(len, k * 0.9 * temp + 4);
      p.x += (d.x / len) * cap;
      p.y += (d.y / len) * cap;
    }
  }

  // 模拟结果常常被斥力推到边界。统一做一次「适配画布」等比缩放并居中，
  // 这样看起来跟力参数无关，永远撑满中间那块区域。
  fitToCanvas(pos, cx, cy);
  return pos;
}

function fitToCanvas(pos: Map<string, Point>, cx: number, cy: number): void {
  const points = [...pos.values()];
  if (points.length < 2) {
    for (const p of points) {
      p.x = cx;
      p.y = cy;
    }
    return;
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const targetW = W - PAD * 2;
  const targetH = H - PAD * 2;

  // 最多放大 2.2 倍，免得两个节点被撑成巨无霸
  const scale = Math.min(targetW / spanX, targetH / spanY, 2.2);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  for (const p of points) {
    p.x = cx + (p.x - midX) * scale;
    p.y = cy + (p.y - midY) * scale;
  }
}