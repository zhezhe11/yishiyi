'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import {
  byDomain,
  newestFirst,
  num,
  occurredAt,
  payloadOf,
  relativeTime,
  str,
  sumBy,
} from '@/lib/local/derive';
import { READING_STATUS } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

export default function BooksPage() {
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
          <h1>书籍</h1>
          <p>读过的、在读的、想读的 —— 以及它们连起来的主题</p>
        </div>
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            加一本
          </button>
        </div>
      </div>

      <div className="tiles">
        <div className="tile">
          <div className="tile-k">今年读完</div>
          <div className="tile-v">
            <strong>{view.finishedThisYear}</strong>
            <span>本</span>
          </div>
          <div className="tile-d dim">累计 {view.finished} 本</div>
        </div>
        <div className="tile">
          <div className="tile-k">在读</div>
          <div className="tile-v">
            <strong>{view.reading.length}</strong>
            <span>本</span>
          </div>
          <div className="tile-d dim">
            {view.reading[0]?.title ?? '书架空着'}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">总页数</div>
          <div className="tile-v">
            <strong>{view.pages}</strong>
            <span>页</span>
          </div>
          <div className="tile-d dim">平均评分 {view.avgRating ?? '—'}</div>
        </div>
        <div className="tile">
          <div className="tile-k">主题</div>
          <div className="tile-v">
            <strong>{view.topics.length}</strong>
            <span>个</span>
          </div>
          <div className="tile-d dim">
            {view.topics.slice(0, 3).map((t) => t.name).join(' · ') || '—'}
          </div>
        </div>
      </div>

      <div className="cols-2">
        <div className="card pad" style={{ padding: '16px 20px' }}>
          <div className="card-h">
            <h3>书架</h3>
            <span className="sub">SORT · DATE DESC</span>
          </div>
          <div className="acts" style={{ margin: '0 -6px' }}>
            {view.all.length === 0 ? (
              <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有书。</p>
            ) : (
              view.all.map((b) => (
                <div className="rec" key={b.id}>
                  <div className="rec-date">
                    <b>{occurredAt(b.record).getDate()}</b>
                    {occurredAt(b.record).getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {b.title}{' '}
                      <span
                        className={`badge ${b.status === 'finished' ? 'b-green' : 'b-blue'}`}
                      >
                        {READING_STATUS[b.status] ?? b.status}
                      </span>
                    </div>
                    <div className="rec-note">
                      {b.author}
                      {b.pages ? ` · ${b.pages} 页` : ''}
                      {b.stars ? ` · ${'★'.repeat(b.stars)}` : ''}
                    </div>
                    <div className="rec-meta">
                      {b.topics.map((t) => (
                        <span className="badge b-gray" key={t}>
                          {t}
                        </span>
                      ))}
                      <span>{relativeTime(occurredAt(b.record))}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card pad">
          <div className="card-h">
            <h3>主题分布</h3>
            <span className="sub">TOPICS</span>
          </div>
          {view.topics.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有主题标签。</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {view.topics.map((t) => (
                <div key={t.name}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      marginBottom: 4,
                    }}
                  >
                    <span>{t.name}</span>
                    <span style={{ color: 'var(--txt-3)' }}>{t.count}</span>
                  </div>
                  <div className="progress-line">
                    <i
                      style={{
                        width: `${Math.round((t.count / view.topics[0].count) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="reading" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function buildView(records: RecordRow[]) {
  const reading = newestFirst(byDomain(records, 'reading'));

  const all = reading.map((r) => {
    const p = payloadOf(r);
    return {
      id: r.id,
      record: r,
      title: str(p, 'title') ?? r.title ?? '未命名',
      author: str(p, 'author') ?? '佚名',
      status: str(p, 'status') ?? 'want',
      pages: num(p, 'pages'),
      stars: num(p, 'rating'),
      topics: (p.topics as string[] | undefined) ?? [],
    };
  });

  const finished = all.filter((b) => b.status === 'finished');
  const year = new Date().getFullYear();
  const finishedThisYear = finished.filter(
    (b) => occurredAt(b.record).getFullYear() === year,
  ).length;

  const topicCount = new Map<string, number>();
  for (const b of all) {
    for (const t of b.topics) {
      topicCount.set(t, (topicCount.get(t) ?? 0) + 1);
    }
  }
  const topics = [...topicCount.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const rated = all.filter((b) => b.stars !== null && b.stars > 0);

  return {
    all,
    reading: all.filter((b) => b.status === 'reading'),
    finished: finished.length,
    finishedThisYear,
    pages: Math.round(sumBy(reading, (r) => num(payloadOf(r), 'pages'))),
    topics,
    avgRating:
      rated.length === 0
        ? null
        : (sumBy(rated, (b) => b.stars) / rated.length).toFixed(1),
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>书籍</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}