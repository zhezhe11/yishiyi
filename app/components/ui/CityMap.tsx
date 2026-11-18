'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { CITY_POINTS, type CityPoint } from '@/lib/local/city-coords';

/**
 * 城市足迹地图。
 *
 * 等距圆柱投影 + 纬度余弦修正，画布贴合国土范围；
 * 滚轮缩放、拖拽平移，标签在屏幕空间排版以保持字号恒定。
 */

const W = 900;
const H = 600;
const PAD = 20;
const MID_LAT = 33;
const COS = Math.cos((MID_LAT * Math.PI) / 180);
const LNG: [number, number] = [73.2, 135.2];
const LAT: [number, number] = [15.6, 50.4];

const SPAN_X = (LNG[1] - LNG[0]) * COS;
const SPAN_Y = LAT[1] - LAT[0];
const SC = Math.min((W - PAD * 2) / SPAN_X, (H - PAD * 2) / SPAN_Y);
const NX = (LNG[0] + LNG[1]) / 2;
const NY = (LAT[0] + LAT[1]) / 2;

function baseX(lng: number): number {
  return W / 2 + (lng - NX) * COS * SC;
}
function baseY(lat: number): number {
  return H / 2 - (lat - NY) * SC;
}

export interface VisitedCity {
  name: string;
  rating: number | null;
  trips: number;
  days: number;
}

interface View {
  z: number;
  tx: number;
  ty: number;
}

export function CityMap({ visited }: { visited: VisitedCity[] }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ z: 1, tx: 0, ty: 0 });
  const [dragging, setDragging] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const visitedMap = useMemo(() => {
    const m = new Map<string, VisitedCity>();
    for (const v of visited) m.set(v.name, v);
    return m;
  }, [visited]);

  const project = (c: CityPoint): [number, number] => [
    W / 2 + (baseX(c.lng) - W / 2) * view.z + view.tx,
    H / 2 + (baseY(c.lat) - H / 2) * view.z + view.ty,
  ];

  // 滚轮缩放：以指针为锚点
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      const py = ((e.clientY - rect.top) / rect.height) * H;

      setView((v) => {
        const z = clamp(v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 1, 6);
        const k = z / v.z;
        return {
          z,
          tx: px - W / 2 - (px - W / 2 - v.tx) * k,
          ty: py - H / 2 - (py - H / 2 - v.ty) * k,
        };
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    setDragging(true);
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = W / rect.width;
    setView((v) => ({
      ...v,
      tx: d.tx + (e.clientX - d.x) * scale,
      ty: d.ty + (e.clientY - d.y) * scale,
    }));
  }

  function onPointerUp() {
    dragRef.current = null;
    setDragging(false);
  }

  function zoomBy(factor: number) {
    setView((v) => {
      const z = clamp(v.z * factor, 1, 6);
      const k = z / v.z;
      // 以画布中心为锚点
      return { z, tx: v.tx * k, ty: v.ty * k };
    });
  }

  const gridLines = useMemo(() => {
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let lo = 75; lo <= 135; lo += 5) {
      const x = W / 2 + (baseX(lo) - W / 2) * view.z + view.tx;
      lines.push({ x1: x, y1: 0, x2: x, y2: H });
    }
    for (let la = 20; la <= 50; la += 5) {
      const y = H / 2 + (baseY(la) - H / 2) * view.z + view.ty;
      lines.push({ x1: 0, y1: y, x2: W, y2: y });
    }
    return lines;
  }, [view]);

  /**
   * 文字与点随缩放一起放大（用户要的是「放大后字也变大」）。
   * 各自设了上限：放到 600% 时如果按比例走，字会有 57 个单位，糊成一片。
   */
  const textScale = Math.min(view.z, 2.4);
  const dotScale = Math.min(view.z, 2.2);
  const fontSize = 9.5 * textScale;
  const labelGap = 6 + 4.4 * dotScale;

  // 标签防重叠：按屏幕坐标贪心占位（尺寸跟着缩放走，否则会误判重叠）
  const labels = useMemo(() => {
    const occupied: Array<{ x: number; y: number; w: number; h: number }> = [];
    const out: Array<{ x: number; y: number; text: string }> = [];

    for (const c of CITY_POINTS) {
      const v = visitedMap.get(c.name);
      if (!v) continue;
      const [x, y] = project(c);
      if (x < -40 || x > W + 40 || y < -20 || y > H + 20) continue;

      const fs = fontSize;
      const w = [...c.name].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? fs : fs * 0.56), 0);
      const box = { x: x + labelGap, y: y - fs / 2, w: w + 2, h: fs + 2 };
      const hit = occupied.some(
        (o) =>
          box.x < o.x + o.w &&
          box.x + box.w > o.x &&
          box.y < o.y + o.h &&
          box.y + box.h > o.y,
      );
      if (hit) continue;
      occupied.push(box);
      out.push({ x: x + labelGap, y: y + fs * 0.32, text: c.name });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, visitedMap, fontSize, labelGap]);

  const zoomPct = Math.round(view.z * 100);

  return (
    <div
      ref={stageRef}
      className={`map-stage${dragging ? ' dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => {
        onPointerUp();
        setTip(null);
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="城市足迹地图">
        <defs>
          <radialGradient id="dotGlow">
            <stop offset="0" stopColor="#5FC7A7" stopOpacity=".45" />
            <stop offset="1" stopColor="#5FC7A7" stopOpacity="0" />
          </radialGradient>
        </defs>

        <g stroke="rgba(203,224,214,.055)" strokeWidth="1">
          {gridLines.map((l, i) => (
            <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
          ))}
        </g>

        {/* 未点亮 */}
        <g fill="rgba(203,224,214,.16)">
          {CITY_POINTS.map((c) => {
            if (visitedMap.has(c.name)) return null;
            const [x, y] = project(c);
            if (x < 0 || x > W || y < 0 || y > H) return null;
            return <circle key={c.name} cx={x} cy={y} r={1.9 * dotScale} />;
          })}
        </g>

        {/* 已点亮 */}
        <g>
          {CITY_POINTS.map((c) => {
            const v = visitedMap.get(c.name);
            if (!v) return null;
            const [x, y] = project(c);
            if (x < -20 || x > W + 20 || y < -20 || y > H + 20) return null;
            return (
              <g
                key={c.name}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() =>
                  setTip({
                    x,
                    y,
                    text: `${c.name} · ${c.province}　${v.rating ? `${v.rating} 分　` : ''}${v.trips} 次${
                      v.days ? `　${v.days} 天` : ''
                    }`,
                  })
                }
                onMouseLeave={() => setTip(null)}
              >
                <circle cx={x} cy={y} r={14 * dotScale} fill="url(#dotGlow)" />
                <circle cx={x} cy={y} r={4.4 * dotScale} fill="#5FC7A7" />
                <circle cx={x} cy={y} r={1.6 * dotScale} fill="#0A0D0C" />
              </g>
            );
          })}
        </g>

        <g
          fontFamily='Inter,"PingFang SC","Microsoft YaHei",sans-serif'
          fontSize={fontSize}
          fill="#A6B1AB"
          pointerEvents="none"
        >
          {labels.map((l) => (
            <text key={l.text} x={l.x} y={l.y}>
              {l.text}
            </text>
          ))}
        </g>
      </svg>

      {tip ? (
        <div
          className="map-tip on"
          style={{
            left: `${(tip.x / W) * 100}%`,
            top: `${(tip.y / H) * 100}%`,
          }}
        >
          {tip.text}
        </div>
      ) : null}

      <div className="map-zoom">
        <button onClick={() => zoomBy(1.5)} aria-label="放大">
          +
        </button>
        <span className="pc">{zoomPct}%</span>
        <button onClick={() => zoomBy(1 / 1.5)} aria-label="缩小">
          −
        </button>
        <button
          className="rst"
          onClick={() => setView({ z: 1, tx: 0, ty: 0 })}
          aria-label="复位视图"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ width: 11, height: 11 }}
          >
            <path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5" />
          </svg>
        </button>
      </div>
    </div>
  );
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}