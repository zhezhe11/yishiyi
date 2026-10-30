'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import {
  byDomain,
  fmtDay,
  num,
  occurredAt,
  payloadOf,
  str,
  sumBy,
} from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

export default function CitiesPage() {
  const { records, status } = useStore();
  const [adding, setAdding] = useState(false);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  if (!view) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>城市足迹</h1>
          <p>去过哪、待了多久、那段时间在做什么</p>
        </div>
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            记一座城市
          </button>
        </div>
      </div>

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="tile">
          <div className="tile-k">去过的城市</div>
          <div className="tile-v">
            <strong>{view.cities.length}</strong>
            <span>座</span>
          </div>
          <div className="tile-d dim">跨 {view.countries} 个国家</div>
        </div>
        <div className="tile">
          <div className="tile-k">累计在外</div>
          <div className="tile-v">
            <strong>{view.totalDays}</strong>
            <span>天</span>
          </div>
          <div className="tile-d dim">含居住与旅行</div>
        </div>
        <div className="tile">
          <div className="tile-k">最近一次</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.cities[0]?.name ?? '—'}
            </strong>
          </div>
          <div className="tile-d dim">
            {view.cities[0] ? fmtDay(view.cities[0].lastAt) : ''}
          </div>
        </div>
      </div>

      {view.cities.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有城市记录。
        </div>
      ) : (
        <div className="cols-3">
          {view.cities.map((c) => (
            <div className="city" key={c.name}>
              <div className="city-cover">
                <span className="cover-count">{c.visits} 次</span>
              </div>
              <div className="city-body">
                <div className="city-h">
                  <h4>{c.name}</h4>
                  <span className="badge b-gray">{c.country}</span>
                </div>
                <div className="city-meta">
                  {c.purposes.join(' · ') || '到访'} · 累计 {c.days} 天
                </div>
                {c.note ? <div className="city-note">{c.note}</div> : null}
                <div className="city-tags">
                  <span className="chip" style={{ height: 24, fontSize: 11 }}>
                    最近 {fmtDay(c.lastAt)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="geo" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function buildView(records: RecordRow[]) {
  const geo = byDomain(records, 'geo');

  const map = new Map<
    string,
    { name: string; country: string; visits: number; days: number; purposes: string[]; note: string; lastAt: Date }
  >();

  for (const r of geo) {
    const p = payloadOf(r);
    const name = str(p, 'place') ?? r.title ?? '未知';
    const cur = map.get(name) ?? {
      name,
      country: str(p, 'country') ?? '',
      visits: 0,
      days: 0,
      purposes: [],
      note: '',
      lastAt: occurredAt(r),
    };
    cur.visits += 1;
    cur.days += num(p, 'days') ?? 0;
    const purpose = str(p, 'purpose');
    if (purpose && !cur.purposes.includes(purposeLabel(purpose))) {
      cur.purposes.push(purposeLabel(purpose));
    }
    if (r.note && !cur.note) cur.note = r.note;
    if (occurredAt(r) > cur.lastAt) cur.lastAt = occurredAt(r);
    map.set(name, cur);
  }

  const cities = [...map.values()].sort(
    (a, b) => b.lastAt.getTime() - a.lastAt.getTime(),
  );

  return {
    cities,
    countries: new Set(cities.map((c) => c.country).filter(Boolean)).size,
    totalDays: Math.round(sumBy(geo, (r) => num(payloadOf(r), 'days'))),
  };
}

function purposeLabel(p: string): string {
  const map: Record<string, string> = {
    live: '居住',
    work: '工作',
    study: '读书',
    travel: '旅行',
    other: '其他',
  };
  return map[p] ?? p;
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>城市足迹</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}