'use client';

import { useMemo, useState } from 'react';

import { buildAxis, spanText } from '@/lib/analysis/time-axis';

/**
 * 事件数轴（时间线页顶部的横轴）。
 *
 * 事件按年份分组排列时，看得出「发生过什么」，看不出「什么时候」。
 * 把所有事件压到同一根横轴上，空白段自己会说话 ——
 * 中间那一大段空，是那阵子什么也没发生。
 */

export interface AxisEvent {
  id: string;
  title: string;
  at: Date;
  /** 成长轨道：student / career */
  track: string;
}

export interface TimeAxisProps {
  events: AxisEvent[];
  /** 点某个点时回调 */
  onSelect?: (id: string) => void;
}

const W = 1000;
const AXIS_Y = 38;
const PAD = 16;

const TRACK_COLOR: Record<string, string> = {
  student: 'var(--blue)',
  career: 'var(--amber)',
};

export function TimeAxis({ events, onSelect }: TimeAxisProps) {
  const [hover, setHover] = useState<string | null>(null);

  const model = useMemo(
    () =>
      buildAxis(
        events.map((e) => ({ id: e.id, title: e.title, at: e.at, track: e.track })),
        { width: W, pad: PAD },
      ),
    [events],
  );

  if (!model) {
    return (
      <div style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        还没有事件，轴画不出来。
      </div>
    );
  }

  const { points: sorted, xOf, ticks, from, to, longest } = model;
  const hovered = hover ? sorted.find((e) => e.id === hover) : null;

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${AXIS_Y + 46}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label="事件时间数轴"
      >
        {/* 刻度竖线 */}
        <g stroke="rgba(52,44,30,.08)" strokeWidth="1">
          {ticks.map((t, i) => (
            <line key={i} x1={t.x} y1={AXIS_Y - 14} x2={t.x} y2={AXIS_Y + 10} />
          ))}
        </g>

        {/* 横轴本体 */}
        <line
          x1={PAD}
          y1={AXIS_Y}
          x2={W - PAD}
          y2={AXIS_Y}
          stroke="rgba(52,44,30,.22)"
          strokeWidth="1"
        />

        {/* 最长的空档 —— 那段空白自己会说话 */}
        {longest.days > 0 ? (
          <g>
            <line
              x1={xOf(longest.from)}
              y1={AXIS_Y - 9}
              x2={xOf(longest.to)}
              y2={AXIS_Y - 9}
              stroke="rgba(176,124,36,.5)"
              strokeWidth="2"
              strokeDasharray="3 3"
            />
            <text
              x={(xOf(longest.from) + xOf(longest.to)) / 2}
              y={AXIS_Y - 14}
              textAnchor="middle"
              fontSize="9.5"
              fill="var(--amber)"
            >
              {`空档 ${longest.days} 天`}
            </text>
          </g>
        ) : null}

        {/* 事件点 */}
        {sorted.map((e) => {
          const x = xOf(e.at.getTime());
          const on = hover === e.id;
          return (
            <g
              key={e.id}
              onMouseEnter={() => setHover(e.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(e.id)}
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
            >
              <circle
                cx={x}
                cy={AXIS_Y}
                r={on ? 5 : 3.4}
                fill={TRACK_COLOR[e.track] ?? 'var(--txt-3)'}
                stroke="#FFFDF8"
                strokeWidth="1.2"
              />
              <title>{`${fmt(e.at)}　${e.title}`}</title>
            </g>
          );
        })}

        {/* 悬停时的小标签 */}
        {hovered ? (
          <g pointerEvents="none">
            <rect
              x={Math.min(
                Math.max(xOf(hovered.at.getTime()) - 70, 0),
                W - 140,
              )}
              y={AXIS_Y - 40}
              width="140"
              height="18"
              rx="4"
              fill="#FFFDF8"
              stroke="rgba(52,44,30,.14)"
            />
            <text
              x={Math.min(
                Math.max(xOf(hovered.at.getTime()), 70),
                W - 70,
              )}
              y={AXIS_Y - 27}
              textAnchor="middle"
              fontSize="10"
              fill="var(--txt)"
            >
              {clip(hovered.title, 14)}
            </text>
          </g>
        ) : null}

        {/* 刻度文字 */}
        {ticks.map((t, i) => (
          <text
            key={i}
            x={t.x}
            y={AXIS_Y + 24}
            textAnchor="middle"
            fontSize="9.5"
            fill="var(--txt-3)"
            fontFamily="var(--mono)"
          >
            {t.label}
          </text>
        ))}

        {/* 两端 */}
        <text x={PAD} y={AXIS_Y + 38} fontSize="9" fill="var(--txt-3)" fontFamily="var(--mono)">
          {fmt(new Date(from))}
        </text>
        <text
          x={W - PAD}
          y={AXIS_Y + 38}
          fontSize="9"
          fill="var(--txt-3)"
          fontFamily="var(--mono)"
          textAnchor="end"
        >
          {fmt(new Date(to))}
        </text>
      </svg>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          marginTop: 10,
          paddingTop: 10,
          borderTop: '1px solid var(--line)',
          fontSize: 11.5,
          color: 'var(--txt-3)',
        }}
      >
        <span>
          跨度{' '}
          <b style={{ fontFamily: 'var(--mono)', color: 'var(--txt-2)' }}>
            {spanText(model.span)}
          </b>
        </span>
        <span>
          事件 <b style={{ fontFamily: 'var(--mono)', color: 'var(--txt-2)' }}>{sorted.length}</b> 件
        </span>
        {longest.days > 0 ? (
          <span>
            最长空档{' '}
            <b style={{ fontFamily: 'var(--mono)', color: 'var(--amber)' }}>
              {longest.days} 天
            </b>
          </span>
        ) : null}
        <span style={{ display: 'inline-flex', gap: 10, marginLeft: 'auto' }}>
          {Object.entries(TRACK_COLOR).map(([k, c]) => (
            <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <i
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: c,
                  display: 'inline-block',
                }}
              />
              {k === 'student' ? '学生轨' : '职场轨'}
            </span>
          ))}
        </span>
      </div>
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
