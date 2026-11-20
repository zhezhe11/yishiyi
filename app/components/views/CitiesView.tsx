'use client';

import { useEffect, useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { AlbumModal } from '@/components/ui/AlbumModal';
import { CityMap, type VisitedCity } from '@/components/ui/CityMap';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { countPhotos, coverPhotos, type PhotoThumb } from '@/lib/db/photos';
import { byDomain, fmtDay, num, occurredAt, payloadOf, str, sumBy } from '@/lib/local/derive';
import { CITY_INDEX, CITY_POINTS, normalizeCity } from '@/lib/local/city-coords';
import type { RecordRow } from '@/lib/db/records';

const PURPOSE: Record<string, string> = {
  live: '居住',
  work: '工作',
  study: '求学',
  travel: '旅行',
  other: '其他',
};

interface Trip {
  id: string;
  at: Date;
  days: number | null;
  cost: number | null;
  rating: number | null;
  purpose: string | null;
  tags: string[];
  note: string | null;
  highlight: string | null;
  avoid: string | null;
}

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
  trips: Trip[];
}

export default function CitiesView() {
  const { records, status, db, userId } = useStore();
  const { open } = useRecordDetail();
  const [adding, setAdding] = useState(false);
  const [detailName, setDetailName] = useState<string | null>(null);

  // 从别处跳进来时带着城市名：/journey?tab=cities&city=泉州 直接把那座城市打开
  useEffect(() => {
    const city = new URLSearchParams(window.location.search).get('city');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
    if (city) setDetailName(city);
  }, []);
  const [album, setAlbum] = useState<{ id: string; title: string } | null>(null);
  const [photoRev, setPhotoRev] = useState(0);

  const { data: photoCounts } = useAsyncData(
    `photo-counts:${userId ?? ''}:${photoRev}`,
    async () => {
      if (!db || !userId) return new Map<string, number>();
      return countPhotos(db, { userId });
    },
  );

  // 城市封面与行程行只读缩略图，不把原图搬进内存
  const { data: covers } = useAsyncData(
    `photo-covers:${userId ?? ''}:${photoRev}`,
    async () => {
      if (!db || !userId) return new Map<string, PhotoThumb[]>();
      return coverPhotos(db, { userId, perRecord: 3 });
    },
  );

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  if (!view) return <Loading />;

  const detail = detailName
    ? view.cities.find((c) => c.name === detailName) ?? null
    : null;

  // 一个城市的照片：按行程从近到远取，最多三张做封面
  function photosOf(city: CityAgg): PhotoThumb[] {
    const out: PhotoThumb[] = [];
    for (const trip of city.trips) {
      for (const p of covers?.get(trip.id) ?? []) {
        if (out.length < 3) out.push(p);
      }
      if (out.length >= 3) break;
    }
    return out;
  }

  function countOf(city: CityAgg): number {
    return city.trips.reduce((n, t) => n + (photoCounts?.get(t.id) ?? 0), 0);
  }

  return (
    <>
      <div className="view-tools">
        <button className="btn btn-primary" onClick={() => setAdding(true)}>
          <Icon name="plus" strokeWidth={2} />
          记录城市
        </button>
      </div>

      <div className="cols-2 cities-split" style={{ gridTemplateColumns: '1.45fr 1fr' }}>
        <div className="map-card">
          <div className="card-h" style={{ marginBottom: 10 }}>
            <h3>点亮地图</h3>
            <span className="sub">
              {view.onMapCount} / {CITY_POINTS.length} CITIES
            </span>
            <div className="right">
              <span className="badge b-green">● 覆盖 {view.provinces} 省</span>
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
              <i style={{ background: 'rgba(203,224,214,.2)' }} />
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
              <div className="tile-k">累计在外</div>
              <div className="tile-v">
                <strong>{view.totalDays}</strong>
                <span>天</span>
              </div>
              <div className="tile-d dim">平均每次 {view.avgDays} 天</div>
            </div>
            <div className="tile">
              <div className="tile-k">总花费</div>
              <div className="tile-v">
                <strong>{view.totalCostWan}</strong>
                <span>万</span>
              </div>
              <div className="tile-d dim">人均 / 次 ¥{view.avgCost.toLocaleString()}</div>
            </div>
            <div className="tile">
              <div className="tile-k">复访</div>
              <div className="tile-v">
                <strong>{view.revisits}</strong>
                <span>座</span>
              </div>
              <div className="tile-d dim">{view.revisitRate}% 的城市去过不止一次</div>
            </div>
          </div>

          <div className="card pad" style={{ padding: '14px 16px' }}>
            <div className="card-h" style={{ marginBottom: 10 }}>
              <h3>不在图上的</h3>
              <span className="sub">{view.offMap.length}</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {view.offMap.length === 0 ? (
                <span style={{ fontSize: 12, color: 'var(--txt-3)' }}>
                  所有到访城市都在图上。
                </span>
              ) : (
                view.offMap.map((c) => (
                  <button className="chip" key={c} onClick={() => setDetailName(c)}>
                    {c}
                  </button>
                ))
              )}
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
              <div style={{ fontSize: 12, color: 'var(--txt-2)', lineHeight: 1.7 }}>
                {view.hardest}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="section-title">
        城市相册 <span className="section-count">共 {view.cities.length} 座</span>
      </div>
      <div className="cols-3">
        {view.albums.length === 0 ? (
          <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
            还没有城市记录。
          </div>
        ) : (
          view.albums.map((c, i) => {
            const photos = photosOf(c);
            const photoTotal = countOf(c);
            const albumTrip = photos[0]?.record_id ?? null;

            return (
            <div
              className="city"
              key={c.name}
              onClick={() => setDetailName(c.name)}
              style={{ cursor: 'pointer' }}
            >
              <div className="city-cover">
                {[0, 1, 2].map((slot) => {
                  const photo = photos[slot];
                  const label =
                    slot === 0
                      ? c.tags[0] ?? c.name
                      : slot === 1
                        ? c.highlight?.split('、')[0] ?? c.country
                        : c.tags[1] ?? '旅途';
                  return (
                    <div
                      key={slot}
                      className={`ph${photo ? '' : ` qz${((i + slot) % 5) + 1}`}`}
                    >
                      {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element -- data URL 走不了 next/image
                        <img
                          src={photo.data}
                          alt={photo.name || c.name}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            display: 'block',
                          }}
                        />
                      ) : null}
                      <span>{label}</span>
                    </div>
                  );
                })}
                <div className="cover-count">
                  {photoTotal > 0 ? `${photoTotal} 张照片` : `${c.visits} 次`}
                </div>
                <button
                  className="cover-mask"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (albumTrip) {
                      setAlbum({ id: albumTrip, title: `${c.name} · ${fmtDay(c.lastAt)}` });
                    } else {
                      setDetailName(c.name);
                    }
                  }}
                >
                  <Icon name="eye" strokeWidth={1.8} />
                  {photoTotal > 0 ? '查看相册' : '查看行程'}
                </button>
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
                      {c.firstAt.getFullYear()}.
                      {String(c.firstAt.getMonth() + 1).padStart(2, '0')}
                    </span>
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAdding(true);
                      }}
                    >
                      + 记录
                    </button>
                  </div>
                </div>
              </div>
            </div>
            );
          }))}
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="geo" />

      <Modal
        open={detail !== null}
        title={detail ? `${detail.name} · 行程簿` : ''}
        sub={detail ? `${detail.visits} TRIPS` : undefined}
        width={560}
        onClose={() => setDetailName(null)}
        footer={
          <>
            <span className="hint">点任意一行可编辑原始记录</span>
            <div className="right">
              <button
                className="btn btn-sm"
                onClick={() => {
                  setDetailName(null);
                  setAdding(true);
                }}
              >
                + 记录
              </button>
              <button className="btn btn-sm btn-primary" onClick={() => setDetailName(null)}>
                关闭
              </button>
            </div>
          </>
        }
      >
        {detail ? (
          <>
            <div
              className="tiles"
              style={{ gridTemplateColumns: 'repeat(4,1fr)', margin: '0 0 14px' }}
            >
              <div className="tile">
                <div className="tile-k">到访</div>
                <div className="tile-v">
                  <strong>{detail.visits}</strong>
                  <span>次</span>
                </div>
                <div className="tile-d dim">{fmtDay(detail.firstAt)} 起</div>
              </div>
              <div className="tile">
                <div className="tile-k">累计</div>
                <div className="tile-v">
                  <strong>{detail.days}</strong>
                  <span>天</span>
                </div>
              </div>
              <div className="tile">
                <div className="tile-k">花费</div>
                <div className="tile-v">
                  <strong>{(detail.cost / 10000).toFixed(1)}</strong>
                  <span>万</span>
                </div>
              </div>
              <div className="tile">
                <div className="tile-k">评分</div>
                <div className="tile-v">
                  <strong>{detail.rating ?? '—'}</strong>
                </div>
              </div>
            </div>

            <div className="acts" style={{ margin: '0 -6px' }}>
              {detail.trips.map((t) => (
                <div
                  className="rec"
                  key={t.id}
                  onClick={() => {
                    setDetailName(null);
                    open(t.id);
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <div className="rec-date">
                    <b>{t.at.getDate()}</b>
                    {t.at.getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {t.at.getFullYear()}.{String(t.at.getMonth() + 1).padStart(2, '0')}.
                      {String(t.at.getDate()).padStart(2, '0')}
                      {t.purpose ? (
                        <span className="badge b-gray">{PURPOSE[t.purpose] ?? t.purpose}</span>
                      ) : null}
                    </div>
                    <div className="rec-note">
                      {[
                        t.days ? `${t.days} 天` : null,
                        t.cost ? `¥${t.cost.toLocaleString()}` : null,
                        t.rating ? `${t.rating} ★` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '这次没有记细节'}
                    </div>
                    {t.note ? <div className="rec-note">{t.note}</div> : null}
                    {(covers?.get(t.id)?.length ?? 0) > 0 ? (
                      <div style={{ display: 'flex', gap: 4, marginTop: 7 }}>
                        {(covers?.get(t.id) ?? []).map((p) => (
                          <button
                            key={p.id}
                            aria-label="查看照片"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAlbum({
                                id: t.id,
                                title: `${detail?.name ?? ''} · ${t.at.getFullYear()}.${String(
                                  t.at.getMonth() + 1,
                                ).padStart(2, '0')}.${String(t.at.getDate()).padStart(2, '0')}`,
                              });
                            }}
                            style={{
                              width: 46,
                              height: 34,
                              padding: 0,
                              borderRadius: 6,
                              overflow: 'hidden',
                              border: '1px solid var(--line)',
                            }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element -- data URL 走不了 next/image */}
                            <img
                              src={p.data}
                              alt={p.name || '行程照片'}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                display: 'block',
                              }}
                            />
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <div className="rec-meta">
                      {t.highlight ? <span>推荐 · {t.highlight}</span> : null}
                      {t.avoid ? <span>避雷 · {t.avoid}</span> : null}
                      {t.tags.map((tag) => (
                        <span className="badge b-gray" key={tag}>
                          {tag}
                        </span>
                      ))}
                      <button
                        className="btn btn-sm"
                        style={{ marginLeft: 'auto', height: 20, padding: '0 8px', fontSize: 11 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAlbum({
                            id: t.id,
                            title: `${detail?.name ?? ''} · ${t.at.getFullYear()}.${String(
                              t.at.getMonth() + 1,
                            ).padStart(2, '0')}.${String(t.at.getDate()).padStart(2, '0')}`,
                          });
                        }}
                      >
                        <Icon name="clip" size={11} strokeWidth={1.8} />
                        照片 {photoCounts?.get(t.id) ?? 0}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </Modal>

      <AlbumModal
        open={album !== null}
        onClose={() => {
          setAlbum(null);
          setPhotoRev((n) => n + 1);
        }}
        recordId={album?.id ?? null}
        title={album ? `${album.title} · 相册` : '相册'}
      />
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

    const cur: CityAgg = map.get(name) ?? {
      name,
      country: str(p, 'country') ?? '',
      visits: 0,
      days: 0,
      cost: 0,
      rating: null,
      tags: [],
      highlight: null,
      avoid: null,
      note: null,
      lastAt: at,
      firstAt: at,
      onMap: CITY_INDEX.has(name),
      trips: [],
    };

    const days = num(p, 'days');
    const cost = num(p, 'cost');
    const rating = num(p, 'rating');
    const tags = (p.tags as string[] | undefined) ?? [];

    cur.visits += 1;
    cur.days += days ?? 0;
    cur.cost += cost ?? 0;
    if (rating !== null) cur.rating = Math.max(cur.rating ?? 0, rating);
    for (const t of tags) if (!cur.tags.includes(t)) cur.tags.push(t);
    cur.highlight ??= str(p, 'highlight');
    cur.avoid ??= str(p, 'avoid');
    cur.note ??= r.note ?? null;
    if (at > cur.lastAt) cur.lastAt = at;
    if (at < cur.firstAt) cur.firstAt = at;
    cur.country ||= str(p, 'country') ?? '';

    cur.trips.push({
      id: r.id,
      at,
      days,
      cost,
      rating,
      purpose: str(p, 'purpose'),
      tags,
      note: r.note ?? str(p, 'note'),
      highlight: str(p, 'highlight'),
      avoid: str(p, 'avoid'),
    });

    map.set(name, cur);
  }

  const cities = [...map.values()]
    .map((c) => ({
      ...c,
      trips: c.trips.slice().sort((a, b) => b.at.getTime() - a.at.getTime()),
    }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());

  const visited: VisitedCity[] = cities
    .filter((c) => c.onMap)
    .map((c) => ({ name: c.name, rating: c.rating, trips: c.visits, days: c.days }));

  const offMap = cities.filter((c) => !c.onMap).map((c) => c.name);

  const totalCost = sumBy(cities, (c) => c.cost);
  const totalDays = sumBy(cities, (c) => c.days);
  const trips = cities.reduce((n, c) => n + c.visits, 0);

  const revisits = cities.filter((c) => c.visits > 1).length;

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
    totalDays,
    avgDays: trips > 0 ? Math.round(totalDays / trips) : 0,
    revisits,
    revisitRate: cities.length === 0 ? 0 : Math.round((revisits / cities.length) * 100),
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
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}