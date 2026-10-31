'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { byDomain, newestFirst, num, occurredAt, payloadOf, relativeTime, str } from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

const ACTIVITY: Record<string, string> = {
  meet: '见面',
  call: '通话',
  event: '活动',
  conflict: '冲突',
  milestone: '里程碑',
  review: '复盘',
};

export default function SocialView() {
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
            记一次见面
          </button></div>

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="tile">
          <div className="tile-k">记录过的人</div>
          <div className="tile-v">
            <strong>{view.people.length}</strong>
            <span>位</span>
          </div>
          <div className="tile-d dim">共 {view.total} 次互动</div>
        </div>
        <div className="tile">
          <div className="tile-k">本月见面</div>
          <div className="tile-v">
            <strong>{view.thisMonth}</strong>
            <span>次</span>
          </div>
          <div className="tile-d dim">
            {view.thisMonth === 0 ? '这个月还没记录' : '继续保持'}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">最久没联系</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.oldest?.name ?? '—'}
            </strong>
          </div>
          <div className="tile-d dim">
            {view.oldest ? relativeTime(view.oldest.lastAt) : ''}
          </div>
        </div>
      </div>

      {view.people.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有人际记录。记一次见面，人物会自动聚起来。
        </div>
      ) : (
        <div className="cols-3">
          {view.people.map((p) => (
            <div className="city" key={p.name}>
              <div className="city-body">
                <div className="city-h">
                  <h4>{p.name}</h4>
                  <div className="right">
                    <span className="badge b-gray">{p.relation ?? '联系人'}</span>
                  </div>
                </div>
                <div className="city-meta">
                  <span>{p.count} 次</span>
                  <span>·</span>
                  <span>最近 {relativeTime(p.lastAt)}</span>
                </div>
                {p.lastNote ? <div className="city-note">{p.lastNote}</div> : null}
                <div className="city-tags">
                  {p.activities.slice(0, 3).map((a) => (
                    <span key={a}>{ACTIVITY[a] ?? a}</span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-title">Recent</div>
      <div className="card pad" style={{ padding: '16px 20px 6px' }}>
        <div className="acts" style={{ margin: '0 -6px' }}>
          {view.recent.map((r) => {
            const p = payloadOf(r);
            return (
              <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                <div className="rec-date">
                  <b>{occurredAt(r).getDate()}</b>
                  {occurredAt(r).getMonth() + 1}月
                </div>
                <div className="rec-body">
                  <div className="rec-title">
                    {r.title ?? str(p, 'personName') ?? '见面'}
                    <span className="badge b-blue">
                      {ACTIVITY[str(p, 'activity') ?? 'meet'] ?? '互动'}
                    </span>
                  </div>
                  {r.note ? <div className="rec-note">{r.note}</div> : null}
                  <div className="rec-meta">
                    {num(p, 'durationMin') ? <span>{num(p, 'durationMin')} MIN</span> : null}
                    <span>{relativeTime(occurredAt(r))}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="social" />
    </>
  );
}

function buildView(records: RecordRow[]) {
  const social = byDomain(records, 'social');
  const now = new Date();

  const map = new Map<
    string,
    { name: string; relation: string | null; count: number; lastAt: Date; lastNote: string | null; activities: string[] }
  >();

  for (const r of social) {
    const p = payloadOf(r);
    const name = str(p, 'personName') ?? r.title ?? '未命名';
    const cur = map.get(name) ?? {
      name,
      relation: str(p, 'relation'),
      count: 0,
      lastAt: occurredAt(r),
      lastNote: null,
      activities: [],
    };
    cur.count += 1;
    const at = occurredAt(r);
    if (at >= cur.lastAt) {
      cur.lastAt = at;
      cur.lastNote = r.note ?? null;
    }
    const act = str(p, 'activity');
    if (act && !cur.activities.includes(act)) cur.activities.push(act);
    map.set(name, cur);
  }

  const people = [...map.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  const oldest = [...people].sort((a, b) => a.lastAt.getTime() - b.lastAt.getTime())[0];

  return {
    people,
    oldest: oldest ?? null,
    total: social.length,
    thisMonth: social.filter((r) => {
      const d = occurredAt(r);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).length,
    recent: newestFirst(social).slice(0, 10),
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>人际</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}