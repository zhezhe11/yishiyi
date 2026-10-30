'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { CityMap, type VisitedCity } from '@/components/ui/CityMap';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { byDomain, fmtDay, num, occurredAt, payloadOf, str, sumBy } from '@/lib/local/derive';
import { CITY_INDEX, CITY_POINTS, normalizeCity } from '@/lib/local/city-coords';
import type { RecordRow } from '@/lib/db/records';

interface CityAgg {
  name: string;
  country: string;
  visits: number;
  days: number;
  cost: number;
  rating: number | null;
  tags: string[];
  highlight: string | null;
  avoid: string | null;
  note: string | null;
  lastAt: Date;
  firstAt: Date;
  onMap: boolean;
}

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
          <p>去过哪里、花了多少、还想不想再去</p>
        </div>
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            记录城市
          </button>
        </div>
      </div>

      <div className="cols-2 cities-split" style={{ gridTemplateColumns: '1.45fr 1fr' }}>
        <div className="map-card">
          <div className="card-h" style={{ marginBottom: 10 }}>
            <h3>点亮地图</h3>
            <span className="sub">
              {view.onMapCount} / {CITY_POINTS.length} CITIES
            </span>
            <div className="right">
              <span className="badge b-green">
                ● 覆盖 {view.provinces} 省
              </span>
              {view.offMap.length > 0 ? (
                <span className="badge b-gray">{view.offMap.length} 座不在图上</span>
              ) : null}
            </div>
          </div>

          <CityMap visited={view.visited} />

          <div className="map-legend">
            <span className="lg">
              <i style={{ background: 'var(--green)', boxShadow: '0 0 8px var(--green)' }} />
              已到访 {view.onMapCount}
            </span>
            <span className="lg">
              <i style={{ background: 'rgba(52,44,30,.2)' }} />
              未点亮 {CITY_POINTS.length - view.onMapCount}
            </span>
            <span style={{ marginLeft: 'auto' }}>滚轮缩放 / 拖拽平移</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="tiles" style={{ gridTemplateColumns: '1fr 1fr', margin: 0 }}>
            <div className="tile">
              <div className="tile-k">去过的城市</div>
              <div className="tile-v">
                <strong>{view.cities.length}</strong>
                <span>座</span>
              </div>
              <div className="tile-d dim">
                {view.northmost ? `最北 ${view.northmost}` : '还没有记录'}
              </div>
            </div>
            <div className="tile">
              <div className="tile-k">总花费</div>
              <div className="tile-v">
                <strong>{view.totalCostWan}</strong>
                <span>万</span>
              </div>
              <div className="tile-d dim">
                人均 / 次 ¥{view.avgCost.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="card pad" style={{ padding: '14px 16px' }}>
            <div className="card-h" style={{ marginBottom: 10 }}>
              <h3>不在图上的</h3>
              <span className="sub">{view.offMap.length}</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {view.offMap.length === 0 ? (
                <span style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
                  所有到访城市都在图上。
                </span>
              ) : (
                view.offMap.map((c) => (
                  <span className="chip" key={c}>
                    {c}
                  </span>
                ))
              )}
              <span className="chip" style={{ borderStyle: 'dashed', color: 'var(--txt-3)' }}>
                + 添加
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 10, lineHeight: 1.6 }}>
              坐标库里没有的城市会单独列在这里，不影响记录。
            </div>
          </div>

          {view.hardest ? (
            <div className="card pad" style={{ padding: '14px 16px' }}>
              <div className="card-h" style={{ marginBottom: 8 }}>
                <h3>最难顶的一次</h3>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--txt-2)', lineHeight: 1.7 }}>
                {view.hardest}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="section-title">
        City Albums <span className="link">全部 {view.cities.length} 座 →</span>
      </div>
      <div className="cols-3">
        {view.albums.length === 0 ? (
          <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
            还没有城市记录。
          </div>
        ) : (
          view.albums.map((c, i) => (
            <div className="city" key={c.name}>
              <div className="city-cover">
                <div className={`ph qz${(i % 5) + 1}`}>
                  <span>{c.tags[0] ?? c.name}</span>
                </div>
                <div className={`ph qz${((i + 1) % 5) + 1}`}>
                  <span>{c.highlight?.split('、')[0] ?? c.country}</span>
                </div>
                <div className={`ph qz${((i + 2) % 5) + 1}`}>
                  <span>{c.tags[1] ?? '旅途'}</span>
                </div>
                <div className="cover-count">{c.visits} 次</div>
              </div>

              <div className="city-body">
                <div className="city-h">
                  <h4>{c.name}</h4>
                  <div className="right">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star key={s} on={(c.rating ?? 0) >= s - 0.4} />
                    ))}
                  </div>
                </div>

                <div className="city-meta">
                  <span>{fmtDay(c.lastAt)}</span>
                  {c.cost > 0 ? (
                    <>
                      <span>·</span>
                      <span>¥{c.cost.toLocaleString()}</span>
                    </>
                  ) : null}
                  {c.days > 0 ? (
                    <>
                      <span>·</span>
                      <span>{c.days} 天</span>
                    </>
                  ) : null}
                </div>

                {c.note ? <div className="city-note">{c.note}</div> : null}

                {c.tags.length > 0 ? (
                  <div className="city-tags">
                    {c.tags.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                ) : null}

                {c.highlight || c.avoid ? (
                  <div className="city-split">
                    {c.highlight ? (
                      <div className="b yes">
                        <span className="k">推荐</span>
                        {c.highlight}
                      </div>
                    ) : null}
                    {c.avoid ? (
                      <div className="b no">
                        <span className="k">避雷</span>
                        {c.avoid}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="city-actions">
                  <span className="trips">
                    <span>行程</span>
                    <b>{c.visits} 次</b>
                    <span>·</span>
                    <span>
                      {c.firstAt.getFullYear()}.{String(c.firstAt.getMonth() + 1).padStart(2, '0')}
                    </span>
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => setAdding(true)}>
                      + 记录
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="geo" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function Star({ on }: { on: boolean }) {
  return (
    <svg
      className={`star${on ? '' : ' off'}`}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 2l3 6.6 7 .8-5.2 4.7 1.5 7L12 17.6 5.7 21.1 7.2 14 2 9.4l7-.8z" />
    </svg>
  );
}

function buildView(records: RecordRow[]) {
  const geo = byDomain(records, 'geo');
  const map = new Map<string, CityAgg>();

  for (const r of geo) {
    const p = payloadOf(r);
    const rawName = str(p, 'place') ?? r.title ?? '未知';
    const name = normalizeCity(rawName);
    const at = occurredAt(r);

    const cur = map.get(name) ?? {
      name,
      country: str(p, 'country') ?? '',
      visits: 0,
      days: 0,
      cost: 0,
      rating: null as number | null,
      tags: [] as string[],
      highlight: null as string | null,
      avoid: null as string | null,
      note: null as string | null,
      lastAt: at,
      firstAt: at,
      onMap: CITY_INDEX.has(name),
    };

    cur.visits += 1;
    cur.days += num(p, 'days') ?? 0;
    cur.cost += num(p, 'cost') ?? 0;
    const rating = num(p, 'rating');
    if (rating !== null) cur.rating = Math.max(cur.rating ?? 0, rating);
    const tags = (p.tags as string[] | undefined) ?? [];
    for (const t of tags) if (!cur.tags.includes(t)) cur.tags.push(t);
    cur.highlight ??= str(p, 'highlight');
    cur.avoid ??= str(p, 'avoid');
    cur.note ??= r.note ?? null;
    if (at > cur.lastAt) cur.lastAt = at;
    if (at < cur.firstAt) cur.firstAt = at;
    cur.country ||= str(p, 'country') ?? '';

    map.set(name, cur);
  }

  const cities = [...map.values()].sort(
    (a, b) => b.lastAt.getTime() - a.lastAt.getTime(),
  );

  const visited: VisitedCity[] = cities
    .filter((c) => c.onMap)
    .map((c) => ({ name: c.name, rating: c.rating, trips: c.visits, days: c.days }));

  const offMap = cities.filter((c) => !c.onMap).map((c) => c.name);

  const totalCost = sumBy(cities, (c) => c.cost);
  const trips = cities.reduce((n, c) => n + c.visits, 0);

  // 最北：纬度最高的已点亮城市
  const north = cities
    .filter((c) => c.onMap)
    .map((c) => ({ name: c.name, lat: CITY_INDEX.get(c.name)?.lat ?? 0 }))
    .sort((a, b) => b.lat - a.lat)[0];

  // 最有话可说的一次：有 avoid 且评分最低的
  const hardest = cities
    .filter((c) => c.avoid || c.note)
    .sort((a, b) => (a.rating ?? 5) - (b.rating ?? 5))[0];

  return {
    cities,
    visited,
    onMapCount: visited.length,
    offMap,
    provinces: new Set(
      visited.map((v) => CITY_INDEX.get(v.name)?.province).filter(Boolean),
    ).size,
    totalCostWan: (totalCost / 10000).toFixed(1),
    avgCost: trips > 0 ? Math.round(totalCost / trips) : 0,
    northmost: north?.name ?? null,
    hardest: hardest
      ? `${hardest.name}：${hardest.avoid ?? hardest.note}${hardest.rating ? `（评分 ${hardest.rating}）` : ''}`
      : null,
    albums: cities.slice(0, 9),
  };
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