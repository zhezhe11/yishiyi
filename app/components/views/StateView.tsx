'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { Compareable } from '@/components/compare/Compareable';
import { dailyAvg } from '@/lib/analysis/series';
import {
  byDomain,
  fmtDateShort,
  newestFirst,
  num,
  occurredAt,
  payloadOf,
  relativeTime,
  startOfDay,
} from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;
const SPAN = 30;

interface Band {
  key: string;
  label: string;
  color: string;
  values: Array<number | null>;
  max: number;
  avg: number | null;
}

export default function StateView() {
  const { records, status } = useStore();
  const { open } = useRecordDetail();
  const [adding, setAdding] = useState(false);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  if (!view) return <Loading />;

  return (
    <>
      <div className="view-tools"><button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            记一条状态
          </button></div>

      <div className="tiles">
        <Compareable
          item={{
            id: 'state.sleep',
            domain: 'state',
            label: '睡眠',
            detail: '每天的平均睡眠小时数',
            series: view.sleepSeries,
            summary:
              view.sleepAvg === null
                ? undefined
                : `均值 ${view.sleepAvg} 小时`,
          }}
        >
          <div className="tile">
            <div className="tile-k">平均睡眠</div>
            <div className="tile-v">
              <strong>{view.sleepAvg ?? '—'}</strong>
              <span>小时</span>
            </div>
            <div className={`tile-d ${view.sleepTrend < 0 ? 'down' : 'up'}`}>
              {view.sleepTrend === 0
                ? '和上周持平'
                : `比上周${view.sleepTrend > 0 ? '多' : '少'} ${Math.abs(view.sleepTrend)} 小时`}
            </div>
          </div>
        </Compareable>
        <Compareable
          item={{
            id: 'state.mood',
            domain: 'state',
            label: '情绪',
            detail: '每天的平均情绪分（1–5）',
            series: view.moodSeries,
            summary:
              view.moodAvg === null
                ? undefined
                : `均值 ${view.moodAvg} 分`,
          }}
        >
          <div className="tile">
            <div className="tile-k">平均情绪</div>
            <div className="tile-v">
              <strong>{view.moodAvg ?? '—'}</strong>
              <span>/ 5</span>
            </div>
            <div className="tile-d dim">记录 {view.moodDays} 天</div>
          </div>
        </Compareable>
        <Compareable
          item={{
            id: 'state.energy',
            domain: 'state',
            label: '精力',
            detail: '每天的平均精力分（1–5）',
            series: view.energySeries,
          }}
        >
          <div className="tile">
            <div className="tile-k">精力低谷</div>
            <div className="tile-v">
              <strong>{view.lowEnergyDays}</strong>
              <span>天</span>
            </div>
            <div className="tile-d dim">近 30 天精力 ≤ 2</div>
          </div>
        </Compareable>
        <div className="tile">
          <div className="tile-k">连续记录</div>
          <div className="tile-v">
            <strong>{view.streak}</strong>
            <span>天</span>
          </div>
          <div className="tile-d dim">{view.total} 条状态记录</div>
        </div>
      </div>

      <div className="card pad">
        <div className="card-h">
          <h3>三条热力带</h3>
          <span className="sub">LAST {SPAN} DAYS</span>
          <div className="right">
            <span className="badge b-gray">同一根时间轴</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
          {view.bands.map((b) => (
            <div key={b.key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  width: 44,
                  fontSize: 11.5,
                  color: 'var(--txt-3)',
                  textAlign: 'right',
                  flex: '0 0 44px',
                }}
              >
                {b.label}
              </span>
              <div style={{ display: 'flex', gap: 2, flex: 1 }}>
                {b.values.map((v, i) => (
                  <div
                    key={i}
                    title={`${fmtDateShort(view.dates[i])}　${
                      v === null ? '无记录' : round1(v)
                    }`}
                    style={{
                      flex: 1,
                      height: 22,
                      borderRadius: 3,
                      background:
                        v === null
                          ? 'rgba(203,224,214,.05)'
                          : `color-mix(in srgb, ${b.color} ${Math.round(
                              18 + (v / b.max) * 72,
                            )}%, transparent)`,
                    }}
                  />
                ))}
              </div>
              <span
                style={{
                  width: 34,
                  fontSize: 10.5,
                  color: 'var(--txt-3)',
                  fontFamily: 'var(--mono)',
                  flex: '0 0 34px',
                }}
              >
                {b.avg === null ? '—' : round1(b.avg)}
              </span>
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: 10,
            paddingLeft: 54,
            fontFamily: 'var(--mono)',
            fontSize: 9,
            color: 'var(--txt-3)',
          }}
        >
          <span>{fmtDateShort(view.dates[0])}</span>
          <span>{fmtDateShort(view.dates[Math.floor(SPAN / 2)])}</span>
          <span>{fmtDateShort(view.dates[SPAN - 1])}</span>
        </div>

        <p style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 12, lineHeight: 1.7 }}>
          三行共用同一根横轴。哪天没睡好、第二天情绪就低 —— 这种关系不靠统计也能一眼看出来。
        </p>
      </div>

      <div className="section-title">Recent</div>
      <div className="card pad" style={{ padding: '16px 20px 6px' }}>
        <div className="acts" style={{ margin: '0 -6px' }}>
          {view.recent.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有状态记录。</p>
          ) : (
            view.recent.map((r) => {
              const p = payloadOf(r);
              return (
                <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                  <div className="rec-date">
                    <b>{occurredAt(r).getDate()}</b>
                    {occurredAt(r).getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {num(p, 'sleepHours') !== null ? `睡 ${num(p, 'sleepHours')} 小时` : '状态'}
                      {num(p, 'mood') !== null ? (
                        <span className="badge b-blue">情绪 {num(p, 'mood')}</span>
                      ) : null}
                      {num(p, 'energy') !== null ? (
                        <span className="badge b-gray">精力 {num(p, 'energy')}</span>
                      ) : null}
                    </div>
                    {r.note ? <div className="rec-note">{r.note}</div> : null}
                    <div className="rec-meta">
                      <span>{relativeTime(occurredAt(r))}</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="state" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buildView(records: RecordRow[]) {
  const state = byDomain(records, 'state');
  const sleepSeries = dailyAvg(state, (r) => num(payloadOf(r), 'sleepHours'));
  const moodSeries = dailyAvg(state, (r) => num(payloadOf(r), 'mood'));
  const energySeries = dailyAvg(state, (r) => num(payloadOf(r), 'energy'));
  const today = startOfDay(new Date());
  const dates = Array.from({ length: SPAN }, (_, i) =>
    new Date(today.getTime() - (SPAN - 1 - i) * DAY),
  );

  const buckets = new Map<number, RecordRow[]>();
  for (const r of state) {
    const key = startOfDay(occurredAt(r)).getTime();
    const list = buckets.get(key) ?? [];
    list.push(r);
    buckets.set(key, list);
  }

  const avgOf = (list: RecordRow[] | undefined, key: string): number | null => {
    if (!list || list.length === 0) return null;
    const vals = list.map((r) => num(payloadOf(r), key)).filter((v): v is number => v !== null);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };

  const series = (key: string) =>
    dates.map((d) => avgOf(buckets.get(d.getTime()), key));

  const sleep = series('sleepHours');
  const mood = series('mood');
  const energy = series('energy');

  const avg = (arr: Array<number | null>) => {
    const vals = arr.filter((v): v is number => v !== null);
    return vals.length === 0 ? null : vals.reduce((a, b) => a + b, 0) / vals.length;
  };

  const lastWeek = sleep.slice(-7);
  const prevWeek = sleep.slice(-14, -7);
  const trend =
    avg(lastWeek) === null || avg(prevWeek) === null
      ? 0
      : Math.round((avg(lastWeek)! - avg(prevWeek)!) * 10) / 10;

  const bands: Band[] = [
    { key: 'sleep', label: '睡眠', color: '#5FC7A7', values: sleep, max: 9, avg: avg(sleep) },
    { key: 'mood', label: '情绪', color: '#C9A464', values: mood, max: 5, avg: avg(mood) },
    { key: 'energy', label: '精力', color: '#5DC79A', values: energy, max: 5, avg: avg(energy) },
  ];

  const daySet = new Set(state.map((r) => startOfDay(occurredAt(r)).getTime()));
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    if (daySet.has(today.getTime() - i * DAY)) streak += 1;
    else if (i > 0) break;
  }

  return {
    dates,
    sleepSeries,
    moodSeries,
    energySeries,
    bands,
    sleepAvg: avg(sleep) === null ? null : round1(avg(sleep)!),
    moodAvg: avg(mood) === null ? null : round1(avg(mood)!),
    sleepTrend: trend,
    moodDays: mood.filter((v) => v !== null).length,
    lowEnergyDays: energy.filter((v) => v !== null && v <= 2).length,
    streak,
    total: state.length,
    recent: newestFirst(state).slice(0, 10),
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>状态</h1>
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}