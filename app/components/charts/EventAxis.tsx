'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { buildTicks, spanText } from '@/lib/analysis/time-axis';
import { Chip } from '@/components/boardui/components/base/badges/chip';

/**
 * 大事件轴。
 *
 * 一条可以拖动的横轴：按住拖动平移，滚轮缩放。
 * 整条人生是底噪，大事件（阶段变更、里程碑、破纪录）是从底噪里立起来的光柱。
 *
 * 为什么要能拖：静态的时间轴只能看「固定一段时间」。人生是有长尾的 ——
 * 三年前那半年发生了什么，缩到那个区间才看得见。
 */

export interface AxisEvent {
  id: string;
  title: string;
  at: Date;
  /** 成长轨道：student / career */
  track: string;
  /** 大事件：立光柱、带标签 */
  major: boolean;
  detail?: string | null;
  stage?: string | null;
}

export interface EventAxisProps {
  events: AxisEvent[];
  /** 点一个大事件时回调 */
  onSelect?: (id: string) => void;
}

const PAD = 30;
const AXIS_Y = 118;
const MIN_SPAN = 3 * 86_400_000;
const DAY = 86_400_000;

/* 颜色全部走现有设计令牌：轴是配角，事件才是主角 */
const ACCENT = 'var(--blue)';

/** 底噪点：按轨道着色，其余记录统一用一个中性色 */
const MINOR_COLOR: Record<string, string> = {
  student: 'rgba(129,140,248,.45)',
  career: 'rgba(95,199,167,.45)',
  mixed: 'rgba(166,177,171,.28)',
};

export function EventAxis({ events, onSelect }: EventAxisProps) {
  // 视野：没手动调过时跟着数据走，手动拖过/缩放过就听用户的
  const [manual, setManual] = useState<{ from: number; to: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ x: number; t: number } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  /**
   * viewBox 宽度跟容器实际像素走，1 个单位 = 1 像素。
   * 固定成 1000 的话，容器只有 600px 时整张图会被缩到 0.6 倍，
   * 9.5px 的刻度字实际只有 5～6px —— 就是「放大也看不清」的原因。
   */
  const [W, setW] = useState(1000);
  // 窄屏放不下 176px 的标签，只在悬停/聚焦时显示当前这一个
  const compact = W < 560;
  // 「今天」的位置挂载时定一次 —— 每次渲染都取，标记会跟着重绘乱跳
  const [now] = useState(() => Date.now());
  const drag = useRef<{ x: number; from: number; to: number; v: number; t: number } | null>(null);
  const glide = useRef<number | null>(null);

  /* ── 数据边界 ── */
  const bounds = useMemo(() => {
    if (events.length === 0) return null;
    const times = events.map((e) => e.at.getTime());
    const from = Math.min(...times);
    const to = Math.max(...times);
    const span = Math.max(to - from, 30 * DAY);
    return { from, to, span: span * 1.12, maxSpan: span * 12 };
  }, [events]);

  /* 初始视野 = 全部 */
  const initial = useMemo(() => {
    if (!bounds) return null;
    const pad = (bounds.span - (bounds.to - bounds.from)) / 2;
    return { from: bounds.from - pad, to: bounds.to + pad };
  }, [bounds]);

  const view = manual ?? initial;

  /* 量一次实际像素宽度，之后容器变化（窗口缩放、侧栏收起）再跟着改 */
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => setW(Math.max(200, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bounds]);

  const clamp = useCallback(
    (v: { from: number; to: number }) => {
      if (!bounds) return v;
      const span = v.to - v.from;
      let { from, to } = v;
      const lo = bounds.from - bounds.maxSpan;
      const hi = bounds.to + bounds.maxSpan;
      if (from < lo) {
        from = lo;
        to = from + span;
      }
      if (to > hi) {
        to = hi;
        from = to - span;
      }
      return { from, to };
    },
    [bounds],
  );

  const xOf = useCallback(
    (t: number) => {
      if (!view) return PAD;
      return PAD + ((t - view.from) / Math.max(1, view.to - view.from)) * (W - PAD * 2);
    },
    [view, W],
  );

  /* ── 滚轮缩放（要非 passive 才能 preventDefault） ── */
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      const cur = view;
      if (!cur) return;
      e.preventDefault();

      const rect = el.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      const ratio = (px - PAD) / (W - PAD * 2);
      const factor = Math.exp(e.deltaY * 0.0016);
      const span = Math.min(
        Math.max((cur.to - cur.from) * factor, MIN_SPAN),
        bounds?.maxSpan ?? Number.MAX_SAFE_INTEGER,
      );
      const t = cur.from + ratio * (cur.to - cur.from);
      const from = t - ratio * span;
      setManual(clamp({ from, to: from + span }));
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clamp, bounds, view, W]);

  /* ── 拖动平移 ── */
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!view) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, from: view.from, to: view.to, v: 0, t: performance.now() };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = (px - PAD) / (W - PAD * 2);
    setCursor({ x: px, t: view ? view.from + ratio * (view.to - view.from) : 0 });

    const d = drag.current;
    if (!d) return;
    const dtPerPx = (d.to - d.from) / (W - PAD * 2);
    const shift = (e.clientX - d.x) * dtPerPx;
    const now = performance.now();
    const dtS = Math.max(0.001, (now - d.t) / 1000);
    d.v = -shift / dtS;
    d.t = now;
    setManual(clamp({ from: d.from - shift, to: d.to - shift }));
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || Math.abs(d.v) < 4000) return;
    glide.current = d.v;
  };

  /* ── 惯性滑行 ── */
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const v = glide.current;
      if (v === null) return;
      glide.current = Math.abs(v) < 400 ? null : v * 0.93;
      if (glide.current !== null) {
        const shift = glide.current * 0.016;
        setManual((cur) => (cur ? clamp({ from: cur.from - shift, to: cur.to - shift }) : cur));
      }
      if (glide.current !== null) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [clamp]);

  /* ── 键盘：左右键在大事件之间跳 ── */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const majors = events.filter((v) => v.major).sort((a, b) => a.at.getTime() - b.at.getTime());
    if (majors.length === 0 || !view) return;
    const cur = view;
    const mid = (cur.from + cur.to) / 2;
    const next =
      e.key === 'ArrowRight'
        ? majors.find((m) => m.at.getTime() > mid) ?? majors[0]
        : [...majors].reverse().find((m) => m.at.getTime() < mid) ?? majors[majors.length - 1];
    const span = cur.to - cur.from;
    setManual(
      clamp({
        from: next.at.getTime() - span / 2,
        to: next.at.getTime() + span / 2,
      }),
    );
    setHover(next.id);
  };

  const reset = () => {
    setManual(null);
  };

  const sorted = useMemo(
    () => [...events].sort((a, b) => a.at.getTime() - b.at.getTime()),
    [events],
  );
  const majors = useMemo(() => sorted.filter((e) => e.major), [sorted]);

  const ticks = useMemo(() => {
    if (!view) return [];
    const minGap = W < 560 ? 64 : 46;
    const out: Array<{ x: number; label: string }> = [];
    let last = -Infinity;
    for (const t of buildTicks(view.from, view.to, xOf)) {
      // 落在视野外、或和上一个刻度挤在一起的就不要了 ——
      // 窄屏下按季度给的刻度会重叠成一团
      if (t.x < 0 || t.x > W) continue;
      if (t.x - last < minGap) continue;
      out.push(t);
      last = t.x;
    }
    return out;
  }, [view, xOf, W]);

  /* 最长空档（整段数据，不随视野变） */
  const longest = useMemo(() => {
    let best = { from: 0, to: 0, days: 0 };
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1].at.getTime();
      const b = sorted[i].at.getTime();
      const gap = Math.round((b - a) / DAY);
      if (gap > best.days) best = { from: a, to: b, days: gap };
    }
    return best;
  }, [sorted]);

  if (!bounds || !view) {
    return (
      <div style={{ color: 'var(--txt-3)', fontSize: 13, padding: '18px 2px' }}>
        还没有事件，轴画不出来。
      </div>
    );
  }

  const hovered = hover ? sorted.find((e) => e.id === hover) : null;
  const readout = hovered ?? (cursor ? null : null);
  const spanDays = (view.to - view.from) / DAY;

  return (
    <div className="eaxis">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} 188`}
        style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'none', cursor: 'grab' }}
        role="img"
        aria-label="大事件轴"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => {
          setCursor(null);
          setHover(null);
        }}
      >
        <defs>
          <linearGradient id="eaxisBeam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={ACCENT} stopOpacity="0.32" />
            <stop offset="1" stopColor={ACCENT} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="eaxisAxis" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor={ACCENT} stopOpacity="0.12" />
            <stop offset="0.5" stopColor={ACCENT} stopOpacity="0.5" />
            <stop offset="1" stopColor={ACCENT} stopOpacity="0.12" />
          </linearGradient>
        </defs>

        {/* 年份竖线 */}
        <g stroke="var(--line)" strokeWidth="1">
          {ticks.map((t, i) => (
            <line key={i} x1={t.x} y1={16} x2={t.x} y2={AXIS_Y + 18} />
          ))}
        </g>

        {/* 刻度文字 */}
        <g fontFamily="var(--mono)" fontSize="12" fill="var(--txt-2)">
          {ticks.map((t, i) => (
            <text
              key={i}
              x={Math.min(Math.max(t.x, 26), W - 26)}
              y={AXIS_Y + 34}
              textAnchor="middle"
            >
              {t.label}
            </text>
          ))}
        </g>

        {/* 十字准星 */}
        {cursor ? (
          <g pointerEvents="none">
            <line
              x1={cursor.x}
              y1={14}
              x2={cursor.x}
              y2={AXIS_Y + 18}
              stroke="var(--line-3)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <rect
              x={Math.min(Math.max(cursor.x - 46, 0), W - 92)}
              y={2}
              width="92"
              height="15"
              rx="4"
              fill="var(--surf-3)"
              stroke="var(--line-2)"
            />
            <text
              x={Math.min(Math.max(cursor.x, 46), W - 46)}
              y={13}
              textAnchor="middle"
              fontSize="11"
              fontFamily="var(--mono)"
              fill={ACCENT}
            >
              {fmt(new Date(cursor.t))}
            </text>
          </g>
        ) : null}

        {/* 空档 */}
        {longest.days > 0 &&
        longest.from >= view.from &&
        longest.to <= view.to ? (
          <g pointerEvents="none">
            <rect
              x={xOf(longest.from)}
              y={AXIS_Y - 12}
              width={Math.max(1, xOf(longest.to) - xOf(longest.from))}
              height="24"
              fill="rgba(234,179,8,.06)"
            />
            <line
              x1={xOf(longest.from)}
              y1={AXIS_Y - 12}
              x2={xOf(longest.to)}
              y2={AXIS_Y + 12}
              stroke="rgba(234,179,8,.32)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <text
              x={(xOf(longest.from) + xOf(longest.to)) / 2}
              y={AXIS_Y + 52}
              textAnchor="middle"
              fontSize="11"
              fill="rgba(234,179,8,.85)"
              fontFamily="var(--mono)"
            >
              {`空档 ${longest.days} 天`}
            </text>
          </g>
        ) : null}

        {/* 普通事件：底噪 */}
        <g>
          {sorted
            .filter((e) => !e.major)
            .map((e) => {
              const x = xOf(e.at.getTime());
              if (x < -4 || x > W + 4) return null;
              return (
                <rect
                  key={e.id}
                  x={x - 1.1}
                  y={AXIS_Y - 1.1}
                  width="2.2"
                  height="2.2"
                  fill={MINOR_COLOR[e.track] ?? MINOR_COLOR.mixed}
                />
              );
            })}
        </g>

        {/* 大事件：光柱 + 菱形 + 标签 */}
        {majors.map((e, i) => {
          const x = xOf(e.at.getTime());
          if (x < -60 || x > W + 60) return null;
          const on = hover === e.id;
          const row = i % 2; // 标签错开两排，挨得近时不会叠在一起
          const top = 12 + row * 36;
          return (
            <g
              key={e.id}
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onMouseEnter={() => setHover(e.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(e.id)}
            >
              {/* 光柱 */}
              <rect
                x={x - 1}
                y={top + 21}
                width="2"
                height={AXIS_Y - top - 21}
                fill="url(#eaxisBeam)"
              />
              {/* 标签在 SVG 上方的 HTML 层，用 BoardUI 的 Chip 渲染 */}
              {/* 事件点 */}
              <g transform={`translate(${x} ${AXIS_Y})`}>
                <circle
                  r={on ? 4.4 : 3.4}
                  fill={ACCENT}
                  stroke="var(--surf-1)"
                  strokeWidth="1.5"
                />
                {on ? (
                  <circle r="9" fill="none" stroke={ACCENT} strokeWidth="1" opacity=".35" />
                ) : null}
              </g>
            </g>
          );
        })}

        {/* 轴本体 */}
        <line
          x1={PAD}
          y1={AXIS_Y}
          x2={W - PAD}
          y2={AXIS_Y}
          stroke="url(#eaxisAxis)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* 今天 */}
        {(() => {
          const x = xOf(now);
          if (x < PAD || x > W - PAD) return null;
          return (
            <g pointerEvents="none">
              <line
                x1={x}
                y1={AXIS_Y - 16}
                x2={x}
                y2={AXIS_Y + 10}
                stroke="var(--line-3)"
                strokeWidth="1"
              />
              <text
                x={x}
                y={AXIS_Y - 20}
                textAnchor="middle"
                fontSize="10.5"
                fontFamily="var(--mono)"
                fill="var(--txt-2)"
              >
                今天
              </text>
            </g>
          );
        })()}
      </svg>

      <div className="eaxis-labels">
        {majors.map((e, i) => {
          const x = xOf(e.at.getTime());
          if (x < -60 || x > W + 60) return null;
          const on = hover === e.id;
          if (compact && !on) return null;
          const row = i % 2;
          return (
            <button
              key={e.id}
              type="button"
              className="eaxis-label"
              style={{
                left: Math.min(Math.max(x, 96), Math.max(96, W - 96)),
                top: row * 34,
              }}
              onMouseEnter={() => setHover(e.id)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(e.id)}
              onBlur={() => setHover(null)}
              onClick={() => onSelect?.(e.id)}
            >
              <Chip variant="caption" color={on ? 'cyan' : 'neutral'}>
                <span className="eaxis-label-date">
                  {e.at.getFullYear()}.{String(e.at.getMonth() + 1).padStart(2, '0')}
                </span>
                <span className="eaxis-label-text">{clip(e.title, compact ? 8 : 11)}</span>
              </Chip>
            </button>
          );
        })}
      </div>

      {/* 读数条 */}
      <div className="eaxis-readout">
        <span>
          SPAN{' '}
          <b>{spanText(view.to - view.from)}</b>
          <i>{spanDays > 60 ? `${Math.round(spanDays)} 天` : ''}</i>
        </span>
        <span>
          EVENTS <b>{sorted.length}</b>
        </span>
        <span>
          MAJOR <b className="major">{majors.length}</b>
        </span>
        <span className="eaxis-legend">
          <i style={{ background: 'rgba(129,140,248,.8)' }} />
          学生轨
          <i style={{ background: 'rgba(95,199,167,.8)' }} />
          职场轨
          <i style={{ background: 'rgba(166,177,171,.45)' }} />
          其余记录
        </span>
        <span className="hintline">拖动平移 · 滚轮缩放 · ← → 跳大事件</span>
        <button className="eaxis-btn" onClick={reset}>
          复位
        </button>
      </div>

      {readout ? (
        <div className="eaxis-card">
          <div className="d">
            {fmt(readout.at)}
            <i>{trackLabel(readout.track)}</i>
          </div>
          <div className="t">{readout.title}</div>
          {readout.detail ? <div className="s">{readout.detail}</div> : null}
          {readout.stage ? <div className="g">{readout.stage}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function fmt(d: Date): string {
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function trackLabel(t: string): string {
  if (t === 'student') return '学生轨';
  if (t === 'career') return '职场轨';
  return '记录';
}
