'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { Compareable } from '@/components/compare/Compareable';
import { dailySum, summarize } from '@/lib/analysis/series';
import {
  average,
  byDomain,
  fmtDateShort,
  newestFirst,
  num,
  occurredAt,
  payloadOf,
  relativeTime,
  round,
  startOfDay,
  streakDays,
  sumBy,
} from '@/lib/local/derive';
import { SPORT_LABEL } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

const SPORT_OPTIONS = ['lift', 'run', 'swim', 'cycle', 'walk'] as const;

export default function FitnessView() {
  const { records, status, add } = useStore();
  const { open } = useRecordDetail();
  const toast = useToast();
  const [adding, setAdding] = useState(false);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  // 快速打卡表单
  const [sport, setSport] = useState<string>('lift');
  const [minutes, setMinutes] = useState('60');
  const [rpe, setRpe] = useState<'low' | 'mid' | 'high'>('mid');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [weightOpen, setWeightOpen] = useState(false);
  const [weightValue, setWeightValue] = useState('');

  if (!view) return <Loading />;

  async function checkIn() {
    setBusy(true);
    try {
      await add({
        domain: 'sport',
        kind: sport === 'run' || sport === 'swim' || sport === 'cycle' || sport === 'walk' ? sport : 'lift',
        occurredAt: new Date(),
        title: SPORT_LABEL[sport] ?? '训练',
        payload: {
          sport,
          durationMin: Number(minutes) || 0,
          rpe: rpe === 'low' ? 4 : rpe === 'mid' ? 6.5 : 9,
        },
        note: note || null,
      });
      toast.show('已打卡');
      setNote('');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '记录失败');
    } finally {
      setBusy(false);
    }
  }

  async function logWeight() {
    const kg = Number(weightValue);
    if (!Number.isFinite(kg) || kg <= 0) {
      toast.show('请输入一个数字');
      return;
    }
    try {
      await add({
        domain: 'body',
        kind: 'weight',
        occurredAt: new Date(),
        title: '体重',
        payload: { weightKg: kg },
      });
      toast.show('已记录体重');
      setWeightOpen(false);
      setWeightValue('');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '记录失败');
    }
  }

  return (
    <>
      <div className="view-tools"><button className="btn" onClick={() => setWeightOpen(true)}>
            <Icon name="scale" strokeWidth={1.8} />
            记体重
          </button>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            详细记录
          </button></div>

      <div className="tiles">
        <Compareable
          item={{
            id: 'sport.duration',
            domain: 'sport',
            label: '训练时长',
            detail: '每天的训练分钟数',
            series: view.trainSeries,
            summary:
              view.trainAvg === null
                ? undefined
                : `日均 ${Math.round(view.trainAvg)} 分钟`,
          }}
        >
          <div className="tile">
            <div className="tile-k">本月训练时长</div>
            <div className="tile-v">
              <strong>{view.monthMinutes}</strong>
              <span>分钟</span>
            </div>
            <div className={`tile-d ${view.monthDelta >= 0 ? 'up' : 'down'}`}>
              {view.monthDelta >= 0 ? '↑' : '↓'} {Math.abs(view.monthDelta)}% 相比上月
            </div>
          </div>
        </Compareable>
        <div className="tile">
          <div className="tile-k">PR 次数</div>
          <div className="tile-v">
            <strong>{view.prCount}</strong>
            <span>次</span>
          </div>
          <div className="tile-d dim">{view.lastPr ?? '还没有 PR'}</div>
        </div>
        <div className="tile">
          <div className="tile-k">连续打卡</div>
          <div className="tile-v">
            <strong>{view.streak}</strong>
            <span>天</span>
          </div>
          <div className="tile-d up">本月 {view.monthDays} 天有记录</div>
        </div>
        <div className="tile">
          <div className="tile-k">最新体重</div>
          <div className="tile-v">
            <strong>{view.weightLatest ?? '—'}</strong>
            <span>kg</span>
          </div>
          <div className="tile-d dim">
            {view.weightChange === null
              ? '还没有体重记录'
              : `近 30 天 ${view.weightChange > 0 ? '+' : ''}${view.weightChange}kg`}
          </div>
        </div>
      </div>

      <div className="cols-2">
        <div className="card pad">
          <div className="card-h">
            <h3>快速打卡</h3>
            <span className="sub">TODAY</span>
            <div className="right">
              {view.todayTrained ? (
                <span className="badge b-green">● 今日已练</span>
              ) : (
                <span className="badge b-gray">今日未练</span>
              )}
            </div>
          </div>
          <div className="quick">
            <div>
              <div className="field-l">
                运动类型 <span className="req">*</span>
              </div>
              <div className="chips">
                {SPORT_OPTIONS.map((s) => (
                  <button
                    key={s}
                    className={`chip${s === sport ? ' on' : ''}`}
                    onClick={() => setSport(s)}
                  >
                    {SPORT_LABEL[s]}
                  </button>
                ))}
              </div>
            </div>
            <div className="row-2">
              <div>
                <div className="field-l">时长</div>
                <div className="input-wrap">
                  <input
                    className="input"
                    inputMode="numeric"
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                  />
                  <span className="unit">MIN</span>
                </div>
              </div>
              <div>
                <div className="field-l">强度</div>
                <div className="seg">
                  {(['low', 'mid', 'high'] as const).map((r, i) => (
                    <button
                      key={r}
                      className={r === rpe ? 'on' : ''}
                      onClick={() => setRpe(r)}
                    >
                      {['低', '中', '高'][i]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <div className="field-l">备注</div>
              <textarea
                className="input"
                rows={2}
                placeholder="今天练了什么、状态如何…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={checkIn}
                disabled={busy}
              >
                {busy ? '保存中…' : '记录这次训练'}
              </button>
              <button className="btn btn-green" onClick={() => setWeightOpen(true)}>
                + 体重
              </button>
            </div>
          </div>
        </div>

        <div className="card pad">
          <div className="card-h">
            <h3>体重追踪</h3>
            <span className="sub">30D</span>
            <div className="right">
              <button className="btn btn-sm" onClick={() => setWeightOpen(true)}>
                记体重
              </button>
            </div>
          </div>
          {view.weightSeries.length < 2 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '28px 0' }}>
              记两次体重就能看到曲线。
            </p>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 8,
                  marginBottom: 4,
                }}
              >
                <span
                  style={{
                    fontFamily: 'var(--mono)',
                    fontSize: 30,
                    letterSpacing: '-.03em',
                  }}
                >
                  {view.weightLatest}
                </span>
                <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>
                  kg · {view.weightLatestDate}
                </span>
                {view.weightChange !== null ? (
                  <span className="badge b-green" style={{ marginLeft: 'auto' }}>
                    {view.weightChange > 0 ? '+' : ''}
                    {view.weightChange}
                  </span>
                ) : null}
              </div>
              <WeightSpark values={view.weightSeries} />
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: '1px solid var(--line)',
                }}
              >
                <div className="box" style={{ flex: 1 }}>
                  <div className="k">起始</div>
                  <div className="v" style={{ fontFamily: 'var(--mono)' }}>
                    {view.weightSeries[0].v} kg
                  </div>
                </div>
                <div className="box" style={{ flex: 1 }}>
                  <div className="k">最低</div>
                  <div className="v" style={{ fontFamily: 'var(--mono)' }}>
                    {Math.min(...view.weightSeries.map((p) => p.v))} kg
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="section-title">
        Training Log <span className="link">最近 {view.log.length} 条 →</span>
      </div>
      <div className="card pad" style={{ padding: '16px 20px 6px' }}>
        <div className="acts" style={{ margin: '0 -6px' }}>
          {view.log.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '12px 6px' }}>
              还没有训练记录。
            </p>
          ) : (
            view.log.map((r) => {
              const p = payloadOf(r);
              const d = occurredAt(r);
              const duration = num(p, 'durationMin');
              return (
                <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                  <div className="rec-date">
                    <b>{d.getDate()}</b>
                    {d.getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {r.title ?? SPORT_LABEL[String(p.sport)] ?? '训练'}{' '}
                      {p.isPb ? <span className="badge b-amber">PR</span> : null}
                      {p.rpe ? (
                        <span className="badge b-gray">强度 {rpeLabel(Number(p.rpe))}</span>
                      ) : null}
                    </div>
                    {r.note ? <div className="rec-note">{r.note}</div> : null}
                    <div className="rec-meta">
                      {duration ? <span>{duration} MIN</span> : null}
                      {num(p, 'distanceKm') ? (
                        <>
                          <span>·</span>
                          <span>{num(p, 'distanceKm')} KM</span>
                        </>
                      ) : null}
                      <span>·</span>
                      <em>{relativeTime(d)}</em>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="sport" />

      <Modal
        open={weightOpen}
        onClose={() => setWeightOpen(false)}
        title="记体重"
        sub="WEIGHT"
        width={360}
        footer={
          <>
            <span className="hint">只存在本机浏览器</span>
            <div className="right">
              <button className="btn" onClick={() => setWeightOpen(false)}>
                取消
              </button>
              <button className="btn btn-primary" onClick={logWeight}>
                保存
              </button>
            </div>
          </>
        }
      >
        <div>
          <div className="field-l">今天的体重</div>
          <div className="input-wrap">
            <input
              className="input"
              inputMode="decimal"
              autoFocus
              placeholder="70.4"
              value={weightValue}
              onChange={(e) => setWeightValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') logWeight();
              }}
            />
            <span className="unit">KG</span>
          </div>
        </div>
      </Modal>
    </>
  );
}

/* ------------------------------------------------------------------ */

function WeightSpark({ values }: { values: Array<{ v: number }> }) {
  const W = 300;
  const H = 96;
  const pad = 12;
  const vals = values.map((p) => p.v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(0.2, max - min);

  const pts = values.map((p, i) => {
    const x = (i / Math.max(1, values.length - 1)) * W;
    const y = pad + (1 - (p.v - min) / span) * (H - pad * 2);
    return [x, y] as const;
  });

  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const last = pts[pts.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: 96, marginTop: 6 }}
      preserveAspectRatio="none"
      role="img"
      aria-label="近 30 天体重曲线"
    >
      <defs>
        <linearGradient id="wfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1F6F5C" stopOpacity=".22" />
          <stop offset="1" stopColor="#1F6F5C" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="wline" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#1F6F5C" />
          <stop offset="1" stopColor="#B07C24" />
        </linearGradient>
      </defs>
      <g stroke="rgba(52,44,30,.06)" strokeWidth="1">
        <line x1="0" y1="24" x2={W} y2="24" />
        <line x1="0" y1="52" x2={W} y2="52" />
        <line x1="0" y1="80" x2={W} y2="80" />
      </g>
      <path d={area} fill="url(#wfill)" />
      <path
        d={line}
        fill="none"
        stroke="url(#wline)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill="#B07C24" />
    </svg>
  );
}

function rpeLabel(v: number): string {
  if (v <= 4) return '低';
  if (v <= 7) return '中';
  return '高';
}

function buildView(records: RecordRow[]) {
  const sport = byDomain(records, 'sport');
  const body = byDomain(records, 'body');

  const thisMonth = sport.filter((r) => {
    const d = occurredAt(r);
    const n = new Date();
    return d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear();
  });
  const lastMonth = sport.filter((r) => {
    const d = occurredAt(r);
    const n = new Date();
    const prev = new Date(n.getFullYear(), n.getMonth() - 1, 1);
    return d.getMonth() === prev.getMonth() && d.getFullYear() === prev.getFullYear();
  });

  const trainSeries = dailySum(sport, (r) => num(payloadOf(r), 'durationMin'));
  const trainSummary = summarize(trainSeries);
  const monthMinutes = Math.round(sumBy(thisMonth, (r) => num(payloadOf(r), 'durationMin')));
  const lastMonthMinutes = Math.round(sumBy(lastMonth, (r) => num(payloadOf(r), 'durationMin')));
  const monthDelta =
    lastMonthMinutes === 0
      ? monthMinutes > 0
        ? 100
        : 0
      : Math.round(((monthMinutes - lastMonthMinutes) / lastMonthMinutes) * 100);

  const prs = sport.filter((r) => payloadOf(r).isPb === true);
  const lastPrRecord = newestFirst(prs)[0];

  const monthDays = new Set(thisMonth.map((r) => startOfDay(occurredAt(r)).getTime())).size;

  const weightRecords = newestFirst(
    body.filter((r) => num(payloadOf(r), 'weightKg') !== null),
  );
  const series = weightRecords
    .map((r) => ({ t: occurredAt(r), v: num(payloadOf(r), 'weightKg') as number }))
    .reverse()
    .slice(-30);

  const latest = series[series.length - 1];
  const oldest = series[0];
  const weightChange =
    latest && oldest ? round(latest.v - oldest.v, 1) : null;

  const today = startOfDay(new Date()).getTime();
  const todayTrained = sport.some(
    (r) => startOfDay(occurredAt(r)).getTime() === today,
  );

  return {
    trainSeries,
    trainAvg: trainSummary.avg,
    monthMinutes,
    monthDelta,
    prCount: prs.length,
    lastPr: lastPrRecord ? `最近：${lastPrRecord.title ?? 'PR'}` : null,
    streak: streakDays(records),
    monthDays,
    weightLatest: latest ? latest.v : null,
    weightLatestDate: latest ? fmtDateShort(latest.t) : '',
    weightChange: weightChange === 0 ? 0 : weightChange,
    weightSeries: series.map((p) => ({ v: p.v })),
    todayTrained,
    log: newestFirst(sport).slice(0, 12),
    avg: average(series.map((s) => s.v)),
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>健身</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}

