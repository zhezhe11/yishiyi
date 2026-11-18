'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { neighborsOf, type GraphData, type GraphNode } from '@/lib/graph/build';
import {
  createSim,
  extent,
  project,
  step,
  warmUp,
  type Camera,
  type Projected,
} from '@/lib/graph/force3d';

/**
 * 三维关系网 —— 画在 canvas 上，透视投影 + 力导向。
 *
 * 操作：拖动旋转、滚轮缩放、悬停高亮邻居、点击节点交给外面处理（通常是跳转板块）。
 * 空闲时慢慢自转；系统开了「减少动态效果」就不转。看不见（滚出视口、切走标签页）
 * 时整个循环停下来，不白烧 CPU。
 */

const BASE_R = 3.4;
const ROTATE_SPEED = 0.0016;

export function Graph3D({
  data,
  height = 460,
  onNodeClick,
  describe,
}: {
  data: GraphData;
  height?: number;
  onNodeClick: (node: GraphNode) => void;
  /** 悬停提示里的第二行：「点击进入 足迹 · 城市」 */
  describe?: (node: GraphNode) => string;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [hover, setHover] = useState<{ node: GraphNode; x: number; y: number } | null>(null);
  const [spinning, setSpinning] = useState(true);

  // 每次数据变化重建布局；先离线跑一段，首帧就是成形的
  const sim = useMemo(() => {
    const kind = new Map(data.nodes.map((n) => [n.id, n.kind]));
    const s = createSim(
      data.nodes.map((n) => ({
        id: n.id,
        mass: n.kind === 'hub' ? 3 : 1,
        charge: n.kind === 'hub' ? 2.6 : 1,
      })),
      data.links.map((l) => {
        const ka = kind.get(l.source);
        const kb = kind.get(l.target);
        const hubEdge = ka === 'hub' || kb === 'hub';
        const journalEdge = ka === 'journal' || kb === 'journal';
        return {
          source: l.source,
          target: l.target,
          length: hubEdge ? (ka === 'hub' && kb === 'hub' ? 140 : 72) : journalEdge ? 34 : 46,
          strength: hubEdge ? 0.05 : 0.07,
        };
      }),
    );
    warmUp(s, 180);
    return s;
  }, [data]);

  // 渲染循环里要读的东西放 ref，避免每帧重建闭包
  const live = useRef({
    cam: { yaw: 0.6, pitch: -0.25, distance: 400 } as Camera,
    focal: 400,
    w: 0,
    h: 0,
    hoverId: null as string | null,
    neighbors: null as Set<string> | null,
    dragging: false,
    projected: [] as Projected[],
    spinning: true,
    visible: true,
    colors: { text: '#e7ece8', halo: '#0d1110', line: 'rgba(203,224,214,' },
    font: 'sans-serif',
  });

  useEffect(() => {
    live.current.spinning = spinning;
  }, [spinning]);

  /* 尺寸、配色 */
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const cs = getComputedStyle(wrap);
    live.current.colors.text = cs.getPropertyValue('--txt').trim() || '#e7ece8';
    live.current.colors.halo = cs.getPropertyValue('--surf-1').trim() || '#121715';
    live.current.font = cs.fontFamily || 'sans-serif';

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      const L = live.current;
      L.w = r.width;
      L.h = r.height;
      L.focal = Math.min(r.width, r.height) * 1.05;
      canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  /* 新数据：相机拉到能装下整张图 */
  useEffect(() => {
    live.current.cam.distance = Math.max(220, extent(sim) * 2.2);
  }, [sim]);

  /* 只在看得见的时候跑 */
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const io = new IntersectionObserver(([e]) => {
      live.current.visible = e.isIntersecting;
    });
    io.observe(wrap);
    return () => io.disconnect();
  }, []);

  /* 渲染循环 */
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const L = live.current;
      if (!L.visible || document.hidden || L.w === 0) return;

      step(sim);
      if (L.spinning && !reduce && !L.dragging && !L.hoverId) L.cam.yaw += ROTATE_SPEED;

      const cx = L.w / 2;
      const cy = L.h / 2;
      const proj = sim.nodes.map((p) => project(p, L.cam, cx, cy, L.focal));
      L.projected = proj;

      // 深度 → 透明度：远的淡一点，有纵深感
      let near = Infinity;
      let far = -Infinity;
      for (const p of proj) {
        near = Math.min(near, p.depth);
        far = Math.max(far, p.depth);
      }
      const span = Math.max(1, far - near);
      const fade = (d: number) => 1 - ((d - near) / span) * 0.6;

      ctx.clearRect(0, 0, L.w, L.h);

      const focus = L.neighbors;
      const hoverId = L.hoverId;

      // 边
      ctx.lineWidth = 1;
      for (const l of sim.links) {
        const a = proj[l.a];
        const b = proj[l.b];
        const idA = sim.nodes[l.a].id;
        const idB = sim.nodes[l.b].id;
        const lit = hoverId && (idA === hoverId || idB === hoverId);
        const dim = focus && !lit;
        const alpha = (lit ? 0.75 : dim ? 0.04 : 0.16) * fade((a.depth + b.depth) / 2);
        ctx.strokeStyle = lit ? `rgba(95,199,167,${alpha})` : `${L.colors.line}${alpha})`;
        ctx.lineWidth = lit ? 1.4 : 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      // 节点：远的先画，近的盖在上面
      const order = proj.map((_, i) => i).sort((i, j) => proj[j].depth - proj[i].depth);
      for (const i of order) {
        const node = data.nodes[i];
        const p = proj[i];
        const r = BASE_R * node.size * p.scale;
        const dim = focus && !focus.has(node.id);
        ctx.globalAlpha = (dim ? 0.12 : 1) * fade(p.depth);
        ctx.fillStyle = node.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.2, r), 0, Math.PI * 2);
        ctx.fill();
        if (node.kind === 'hub' || node.id === hoverId) {
          ctx.lineWidth = node.id === hoverId ? 2 : 1.2;
          ctx.strokeStyle = L.colors.text;
          ctx.globalAlpha *= node.id === hoverId ? 0.9 : 0.35;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // 标签：板块一直显示；其余的在聚焦时、或离得够近时显示。
      // 近的、板块、聚焦的先占位置，后面和已有标签重叠的就不画 —— 中间挤成一团时才读得清
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      const placed: Array<[number, number, number, number]> = [];
      const labelOrder = [...order].reverse().sort((i, j) => {
        const rank = (k: number) =>
          data.nodes[k].kind === 'hub' ? 0 : focus?.has(data.nodes[k].id) ? 1 : 2;
        return rank(i) - rank(j);
      });
      for (const i of labelOrder) {
        const node = data.nodes[i];
        const p = proj[i];
        const r = BASE_R * node.size * p.scale;
        const inFocus = focus?.has(node.id);
        const show =
          node.kind === 'hub' ||
          inFocus ||
          (!focus && node.kind === 'entity' && (r > 6 || data.nodes.length < 40));
        if (!show || (focus && !inFocus)) continue;

        const hub = node.kind === 'hub';
        ctx.font = `${hub ? 600 : 400} ${hub ? 13 : 12}px ${L.font}`;
        const tw = ctx.measureText(node.label).width;
        const box: [number, number, number, number] = [p.x - tw / 2 - 2, p.y + r + 3, tw + 4, 16];
        const hit = placed.some(
          ([x, y, w, h]) => box[0] < x + w && box[0] + box[2] > x && box[1] < y + h && box[1] + box[3] > y,
        );
        if (hit && node.id !== hoverId) continue;
        placed.push(box);
        ctx.globalAlpha = fade(p.depth) * (hub || inFocus ? 1 : 0.8);
        ctx.lineWidth = 3;
        ctx.strokeStyle = L.colors.halo;
        ctx.strokeText(node.label, p.x, p.y + r + 4);
        ctx.fillStyle = L.colors.text;
        ctx.fillText(node.label, p.x, p.y + r + 4);
      }
      ctx.globalAlpha = 1;
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [sim, data]);

  /* 滚轮缩放（非 passive，才拦得下页面滚动） */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = live.current.cam;
      cam.distance = Math.min(2400, Math.max(80, cam.distance * Math.exp(e.deltaY * 0.0012)));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  /* 指针：拖动旋转、悬停、点击 */
  const press = useRef<{ x: number; y: number; yaw: number; pitch: number; moved: boolean } | null>(
    null,
  );

  function pick(clientX: number, clientY: number): number {
    const canvas = canvasRef.current;
    if (!canvas) return -1;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const proj = live.current.projected;
    let best = -1;
    let bestDepth = Infinity;
    for (let i = 0; i < proj.length; i++) {
      const p = proj[i];
      const r = Math.max(6, BASE_R * data.nodes[i].size * p.scale + 3);
      if ((p.x - x) ** 2 + (p.y - y) ** 2 <= r * r && p.depth < bestDepth) {
        best = i;
        bestDepth = p.depth;
      }
    }
    return best;
  }

  function setHovered(i: number, clientX: number, clientY: number) {
    const L = live.current;
    const node = i >= 0 ? data.nodes[i] : null;
    const rect = wrapRef.current?.getBoundingClientRect();
    const x = Math.min((rect?.width ?? 400) - 210, Math.max(8, clientX - (rect?.left ?? 0) + 14));
    const y = Math.max(8, clientY - (rect?.top ?? 0) + 14);
    if ((node?.id ?? null) === L.hoverId) {
      if (node) setHover((h) => (h ? { ...h, x, y } : h));
      return;
    }
    L.hoverId = node?.id ?? null;
    L.neighbors = node ? neighborsOf(data, node.id) : null;
    setHover(node ? { node, x, y } : null);
  }

  return (
    <div className="g3d" ref={wrapRef} style={{ height }}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`关系网：${data.nodes.length} 个节点，${data.links.length} 条连接。拖动旋转，滚轮缩放，点节点进入对应板块`}
        style={{ cursor: hover ? 'pointer' : 'grab' }}
        onPointerDown={(e) => {
          press.current = {
            x: e.clientX,
            y: e.clientY,
            yaw: live.current.cam.yaw,
            pitch: live.current.cam.pitch,
            moved: false,
          };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* 合成事件会抛 */
          }
        }}
        onPointerMove={(e) => {
          const pr = press.current;
          if (pr) {
            const dx = e.clientX - pr.x;
            const dy = e.clientY - pr.y;
            if (!pr.moved && Math.hypot(dx, dy) > 4) {
              pr.moved = true;
              live.current.dragging = true;
              setHovered(-1, e.clientX, e.clientY);
            }
            if (pr.moved) {
              const cam = live.current.cam;
              cam.yaw = pr.yaw + dx * 0.006;
              cam.pitch = Math.max(-1.35, Math.min(1.35, pr.pitch + dy * 0.006));
              return;
            }
          }
          setHovered(pick(e.clientX, e.clientY), e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          const pr = press.current;
          press.current = null;
          live.current.dragging = false;
          if (pr && !pr.moved) {
            const i = pick(e.clientX, e.clientY);
            if (i >= 0) onNodeClick(data.nodes[i]);
          }
        }}
        onPointerLeave={() => {
          if (!press.current) setHovered(-1, 0, 0);
        }}
      />

      {hover ? (
        <div className="g3d-tip" style={{ left: hover.x, top: hover.y }}>
          <b>{hover.node.label}</b>
          {describe ? <span>{describe(hover.node)}</span> : null}
        </div>
      ) : null}

      <div className="g3d-tools">
        <button
          type="button"
          className="g3d-btn"
          onClick={() => setSpinning((v) => !v)}
          aria-pressed={!spinning}
        >
          {spinning ? '暂停旋转' : '继续旋转'}
        </button>
        <button
          type="button"
          className="g3d-btn"
          onClick={() => {
            const cam = live.current.cam;
            cam.yaw = 0.6;
            cam.pitch = -0.25;
            cam.distance = Math.max(220, extent(sim) * 2.2);
          }}
        >
          回到全景
        </button>
      </div>

      <div className="g3d-hint">拖动旋转 · 滚轮缩放 · 点节点进入板块</div>
    </div>
  );
}
