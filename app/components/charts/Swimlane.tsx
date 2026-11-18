'use client';

import { useMemo, useRef, useState } from 'react';

import { DOMAIN_META } from '@/lib/local/presentation';
import { occurredAt } from '@/lib/local/derive';
import type { Domain } from '@/lib/domain/types';
import type { RecordRow } from '@/lib/db/records';

/**
 * 泳道时间轴（§30.2）。
 *
 * 每个域一条泳道，共用同一根横轴 —— 这是整个产品的核心视图：
 * 单看一个域只是流水账，并排放在一条时间轴上才看得出「那阵子同时发生了什么」。
 */

const GUTTER = 62;
const RIGHT = 12;
const LANE_H = 30;
const BLOCK_W = 5;
const BLOCK_H = 12;

export interface SwimlaneProps {
  records: RecordRow[];
  /** 显示最近多少天 */
  days: number;
  /** 后加的域排在后面 */
  order?: Domain[];
}

const DEFAULT_ORDER: Domain[] = [
  'state', 'body', 'sport', 'skill', 'stage', 'geo',
  'reading', 'finance', 'social', 'goal', 'work', 'trend',
];

export function Swimlane({ records, days, order = DEFAULT_ORDER }: SwimlaneProps) {
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const dragRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const W = 1000;
  // 挂载时定一次"现在" —— 每次渲染都取会让刻度在交互中抖动
  const [now] = useState(() => Date.now());
  const from = now - days * 86_400_000;

  /** 只画有数据的域 —— 空泳道会把图撑成一堆横线 */
  const lanes = useMemo(() => {
    const inRange = records.filter((r) => {
      const t = occurredAt(r).getTime();
      return t >= from && t <= now;
    });
    const byDomain = new Map<Domain, RecordRow[]>();
    for (const r of inRange) {
      const d = r.domain as Domain;
      const list = byDomain.get(d) ?? [];
      list.push(r);
      byDomain.set(d, list);
    }
    return order
      .filter((d) => byDomain.has(d))
      .map((d) => ({ domain: d, rows: byDomain.get(d)! }));
  }, [records, from, now, order]);

  const H = Math.max(80, lanes.length * LANE_H + 26);
  const plotW = W - GUTTER - RIGHT;

  const xOf = (t: number) =>
    GUTTER + ((t - from) / Math.max(1, now - from)) * plotW;

  const yOf = (i: number) => 18 + i * LANE_H + LANE_H / 2;

  // 时间刻度：按跨度选 4 个点
  const ticks = useMemo(() => {
    const out: Array<{ x: number; label: string }> = [];
    for (let i = 0; i <= 4; i++) {
      const t = from + ((now - from) * i) / 4;
      const d = new Date(t);
      out.push({
        x: xOf(t),
        label: `${d.getMonth() + 1}/${d.getDate()}`,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, now, days]);

  /** 选中区间内的统计 */
  const summary = useMemo(() => {
    if (!range) return null;
    const lo = Math.min(range.from, range.to);
    const hi = Math.max(range.from, range.to);
    const counts = new Map<string, number>();
    let total = 0;
    for (const r of records) {
      const t = occurredAt(r).getTime();
      if (t < lo || t > hi) continue;
      total += 1;
      const label = DOMAIN_META[r.domain as Domain]?.label ?? r.domain;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return {
      lo,
      hi,
      total,
      items: [...counts.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [range, records]);

  const xToTime = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg) return from;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const ratio = (px - GUTTER) / plotW;
    return from + Math.min(1, Math.max(0, ratio)) * (now - from);
  };

  if (lanes.length === 0) {
    return (
      <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        这段时间还没有记录。
      </div>
    );
  }

  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'none' }}
        role="img"
        aria-label="所有域的时间轴"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const t = xToTime(e.clientX);
          dragRef.current = t;
          setRange({ from: t, to: t });
        }}
        onPointerMove={(e) => {
          if (dragRef.current === null) return;
          setRange({ from: dragRef.current, to: xToTime(e.clientX) });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        {/* 时间刻度线 */}
        <g stroke="rgba(203,224,214,.07)" strokeWidth="1">
          {ticks.map((t, i) => (
            <line key={i} x1={t.x} y1={10} x2={t.x} y2={H - 8} />
          ))}
        </g>

        {/* 泳道 */}
        {lanes.map((lane, i) => {
          const meta = DOMAIN_META[lane.domain];
          const y = yOf(i);
          return (
            <g key={lane.domain}>
              <text
                x={GUTTER - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--txt-3)"
              >
                {meta?.label ?? lane.domain}
              </text>
              <line
                x1={GUTTER}
                y1={y}
                x2={W - RIGHT}
                y2={y}
                stroke="rgba(203,224,214,.05)"
                strokeWidth="1"
              />
              {lane.rows.map((r) => {
                const x = xOf(occurredAt(r).getTime());
                const isEvent =
                  r.payload?.isPb === true ||
                  r.kind === 'milestone' ||
                  r.kind === 'stage';
                return (
                  <g key={r.id}>
                    <rect
                      x={x - BLOCK_W / 2}
                      y={y - BLOCK_H / 2}
                      width={BLOCK_W}
                      height={BLOCK_H}
                      rx={1.5}
                      fill={meta?.dot ?? 'var(--txt-3)'}
                      opacity={isEvent ? 1 : 0.78}
                    >
                      <title>
                        {`${occurredAt(r).toLocaleDateString()}　${r.title ?? ''}`}
                      </title>
                    </rect>
                    {isEvent ? (
                      <circle cx={x} cy={y - BLOCK_H / 2 - 3} r={1.8} fill={meta?.dot} />
                    ) : null}
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* 框选 */}
        {range && Math.abs(range.to - range.from) > 0 ? (
          <rect
            x={xOf(Math.min(range.from, range.to))}
            y={8}
            width={Math.max(1, xOf(Math.max(range.from, range.to)) - xOf(Math.min(range.from, range.to)))}
            height={H - 18}
            fill="rgba(95,199,167,.10)"
            stroke="rgba(95,199,167,.45)"
            strokeWidth="1"
            pointerEvents="none"
          />
        ) : null}
      </svg>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          paddingLeft: `${(GUTTER / W) * 100}%`,
          paddingRight: `${(RIGHT / W) * 100}%`,
          fontFamily: 'var(--mono)',
          fontSize: 9.5,
          color: 'var(--txt-3)',
          marginTop: 4,
        }}
      >
        {ticks.map((t, i) => (
          <span key={i}>{t.label}</span>
        ))}
      </div>

      {summary ? (
        <div
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px solid var(--line)',
            fontSize: 12,
            display: 'flex',
            gap: 14,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <b style={{ fontSize: 12.5 }}>
            {new Date(summary.lo).toLocaleDateString()} –{' '}
            {new Date(summary.hi).toLocaleDateString()}
          </b>
          <span style={{ color: 'var(--txt-3)' }}>共 {summary.total} 条</span>
          {summary.items.map(([label, n]) => (
            <span key={label} style={{ color: 'var(--txt-2)' }}>
              {label} <b style={{ fontFamily: 'var(--mono)' }}>{n}</b>
            </span>
          ))}
          <button
            className="btn btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => setRange(null)}
          >
            取消选择
          </button>
        </div>
      ) : (
        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 10 }}>
          在图上拖选一段时间，看那段时间各域都发生了什么。
        </div>
      )}
    </div>
  );
}