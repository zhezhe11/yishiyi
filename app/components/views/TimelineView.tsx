'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { TimeAxis } from '@/components/charts/TimeAxis';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import {
  byDomain,
  newestFirst,
  occurredAt,
  payloadOf,
  relativeTime,
  str,
} from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

interface EventItem {
  id: string;
  title: string;
  at: Date;
  year: number;
  stage: string | null;
  detail: string | null;
  track: string;
}

export default function TimelineView() {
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
            记一件大事
          </button></div>

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="tile">
          <div className="tile-k">累计事件</div>
          <div className="tile-v">
            <strong>{view.events.length}</strong>
            <span>件</span>
          </div>
          <div className="tile-d dim">跨 {view.years.length} 个年份</div>
        </div>
        <div className="tile">
          <div className="tile-k">最近一件</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.events[0]?.title.slice(0, 8) ?? '—'}
            </strong>
          </div>
          <div className="tile-d dim">
            {view.events[0]
              ? `${view.events[0].year}.${String(view.events[0].at.getMonth() + 1).padStart(2, '0')}`
              : ''}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">当前阶段</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.currentStage ?? '—'}
            </strong>
          </div>
          <div className="tile-d dim">{view.currentSince ?? ''}</div>
        </div>
      </div>

      {view.years.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有事件。记下「搬到某座城市」「换工作」这类转折点，回头看会很有用。
        </div>
      ) : (
        <>
          <div className="card pad" style={{ marginBottom: 18 }}>
            <div className="card-h" style={{ marginBottom: 10 }}>
              <h3>时间数轴</h3>
              <span className="sub">TIMELINE</span>
              <div className="right">
                <span className="badge b-gray">点一个点可直接打开那件事</span>
              </div>
            </div>
            <TimeAxis
              events={view.events.map((e) => ({
                id: e.id,
                title: e.title,
                at: e.at,
                track: e.track,
              }))}
              onSelect={(id) => open(id)}
            />
          </div>

          {view.years.map((year) => (
            <div key={year}>
              <div className="section-title">{year}</div>
              <div className="card pad" style={{ padding: '16px 20px 6px' }}>
                <div className="acts" style={{ margin: '0 -6px' }}>
                  {view.byYear[year].map((e) => (
                    <div className="rec" key={e.id} onClick={() => open(e.id)} style={{ cursor: 'pointer' }}>
                      <div className="rec-date">
                        <b>{e.at.getDate()}</b>
                        {e.at.getMonth() + 1}月
                      </div>
                      <div className="rec-body">
                        <div className="rec-title">{e.title}</div>
                        {e.detail ? <div className="rec-note">{e.detail}</div> : null}
                        <div className="rec-meta">
                          {e.stage ? (
                            <span className="badge b-blue">{e.stage}</span>
                          ) : null}
                          <span>{relativeTime(e.at)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </>
      )}

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="stage" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function buildView(records: RecordRow[]) {
  const stage = byDomain(records, 'stage');

  const events: EventItem[] = newestFirst(stage).map((r) => {
    const p = payloadOf(r);
    const at = occurredAt(r);
    return {
      id: r.id,
      title: r.title ?? str(p, 'stageTitle') ?? '未命名事件',
      at,
      year: at.getFullYear(),
      stage: str(p, 'stageTitle'),
      detail: str(p, 'detail') ?? r.note ?? null,
      track: str(p, 'track') ?? 'career',
    };
  });

  const byYear: Record<number, EventItem[]> = {};
  for (const e of events) {
    (byYear[e.year] ??= []).push(e);
  }
  const years = Object.keys(byYear)
    .map(Number)
    .sort((a, b) => b - a);

  const current = stage.find((r) => payloadOf(r).isCurrent === true);

  return {
    events,
    byYear,
    years,
    currentStage: current ? (current.title ?? null) : (events[0]?.title ?? null),
    currentSince: current
      ? `自 ${occurredAt(current).getFullYear()}.${String(
          occurredAt(current).getMonth() + 1,
        ).padStart(2, '0')}`
      : '',
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>事件时间线</h1>
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}