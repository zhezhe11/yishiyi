'use client';

import { useEffect, useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { BookDetail } from '@/components/book/BookDetail';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { WordCloud } from '@/components/charts/WordCloud';
import { bookExtras, type BookExtra } from '@/lib/db/book-notes';
import {
  byDomain,
  num,
  occurredAt,
  payloadOf,
  str,
  sumBy,
} from '@/lib/local/derive';
import { READING_STATUS } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

const GOAL_KEY = 'yishiyi.readingGoal';
const DEFAULT_GOAL = 12;

const STATUS_TABS = [
  { key: 'all', label: '全部' },
  { key: 'want', label: '想读' },
  { key: 'reading', label: '在读' },
  { key: 'finished', label: '已读' },
  { key: 'abandoned', label: '弃读' },
];

const STATUS_BADGE: Record<string, string> = {
  finished: 'b-green',
  reading: 'b-blue',
  want: 'b-gray',
  abandoned: 'b-amber',
};

interface Book {
  key: string;
  title: string;
  author: string;
  status: string;
  pages: number | null;
  stars: number | null;
  topics: string[];
  notes: string[];
  firstAt: Date;
  lastAt: Date;
  /** 同一本书被记录过多次时，首尾相差就是读完它花了多久 */
  days: number | null;
  latestId: string;
}

export default function BooksView() {
  const { records, status, db, userId } = useStore();
  const { open } = useRecordDetail();
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState('all');
  const [goal, setGoal] = useState(DEFAULT_GOAL);
  const [editing, setEditing] = useState(false);
  const [draftGoal, setDraftGoal] = useState(DEFAULT_GOAL);
  const [detail, setDetail] = useState<Book | null>(null);
  const [extrasRev, setExtrasRev] = useState(0);

  const { data: extras } = useAsyncData(`book-extras:${userId ?? ''}:${extrasRev}`, async () => {
    if (!db || !userId) return new Map<string, BookExtra>();
    return bookExtras(db, { userId });
  });

  useEffect(() => {
    const raw = localStorage.getItem(GOAL_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载后读一次本地设置
    setGoal(raw ? Math.max(1, Number(raw) || DEFAULT_GOAL) : DEFAULT_GOAL);
  }, []);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records, goal) : null),
    [records, status, goal],
  );

  if (!view) return <Loading />;

  const shown = tab === 'all' ? view.books : view.books.filter((b) => b.status === tab);

  function openGoal() {
    setDraftGoal(goal);
    setEditing(true);
  }

  function saveGoal() {
    const n = Math.min(200, Math.max(1, Math.round(draftGoal) || DEFAULT_GOAL));
    setGoal(n);
    localStorage.setItem(GOAL_KEY, String(n));
    setEditing(false);
  }

  return (
    <>
      <div className="view-tools">
        <button className="btn btn-primary" onClick={() => setAdding(true)}>
          <Icon name="plus" strokeWidth={2} />
          加一本
        </button>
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
          <div className="tile-d dim">{view.reading[0]?.title ?? '书架空着'}</div>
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
          <div className="tile-k">读完率</div>
          <div className="tile-v">
            <strong>{view.finishRate}</strong>
            <span>%</span>
          </div>
          <div className="tile-d dim">
            {view.abandoned} 本弃读 · 作者 {view.authors.length} 位
          </div>
        </div>
      </div>

      <div className="goal-card" style={{ marginBottom: 18 }}>
        <div className="ring">
          <svg width="60" height="60" aria-hidden="true">
            <circle cx="30" cy="30" r="25" fill="none" stroke="rgba(52,44,30,.09)" strokeWidth={5} />
            <circle
              cx="30"
              cy="30"
              r="25"
              fill="none"
              stroke="var(--green)"
              strokeWidth={5}
              strokeLinecap="round"
              strokeDasharray="157"
              strokeDashoffset={157 - 157 * view.progress}
            />
          </svg>
          <div className="val">
            {Math.round(view.progress * 100)}%
            <small>
              {view.finishedThisYear} / {view.goalLabel}
            </small>
          </div>
        </div>
        <div className="txt">
          <h4>
            {view.year} 年度目标 · {view.goal} 本{' '}
            {view.remaining > 0 ? (
              <span className="badge b-blue">还剩 {view.remaining} 本</span>
            ) : (
              <span className="badge b-green">已达标</span>
            )}
          </h4>
          <p>{view.paceLine}</p>
          <div className="goal-bar">
            <i style={{ width: `${Math.min(100, view.progress * 100)}%` }} />
          </div>
        </div>
        <button className="btn btn-sm" onClick={openGoal}>
          改目标
        </button>
      </div>

      <div className="tabs">
        {STATUS_TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label} <span className="num">{view.counts[t.key] ?? 0}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13, marginBottom: 18 }}>
          {view.books.length === 0 ? '还没有书。' : '这个状态下一本都没有。'}
        </div>
      ) : (
        <div className="cols-3" style={{ marginBottom: 18 }}>
          {shown.map((b, i) => {
            const extra = extras?.get(b.key);
            return (
            <div
              key={b.key}
              className={`book${i % 3 === 1 ? ' g2' : i % 3 === 2 ? ' g3' : ''}`}
              onClick={() => setDetail(b)}
              style={{ cursor: 'pointer' }}
            >
              <div className="spine" />
              <div className="book-body">
                <h4>
                  {b.title}{' '}
                  <span className={`badge ${STATUS_BADGE[b.status] ?? 'b-gray'}`}>
                    {READING_STATUS[b.status] ?? b.status}
                  </span>
                </h4>
                <div className="author">
                  {b.author}
                  {b.pages ? ` · ${b.pages} 页` : ''}
                </div>
                {b.notes.length > 0 ? <div className="note">{b.notes[b.notes.length - 1]}</div> : null}
                <div className="foot">
                  <span>
                    {b.lastAt.getMonth() + 1}.{String(b.lastAt.getDate()).padStart(2, '0')}{' '}
                    {b.status === 'finished' ? '读完' : '起'}
                  </span>
                  {b.days !== null ? (
                    <>
                      <span>·</span>
                      <span className="days">用了 {b.days} 天</span>
                    </>
                  ) : null}
                  {b.topics.length > 0 ? (
                    <>
                      <span>·</span>
                      <span>{b.topics[0]}</span>
                    </>
                  ) : null}
                  {extra?.notes ? (
                    <>
                      <span>·</span>
                      <span className="days">{extra.notes} 条笔记</span>
                    </>
                  ) : null}
                  {extra?.hasMap ? (
                    <>
                      <span>·</span>
                      <span>导图</span>
                    </>
                  ) : null}
                  {b.stars ? (
                    <span className="stars">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star key={s} on={b.stars! >= s - 0.4} />
                      ))}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}

      <div className="cols-2">
        <div className="card pad">
          <div className="card-h">
            <h3>主题词云</h3>
            <span className="sub">TOPICS</span>
            <div className="right">
              <span className="badge b-gray">{view.topics.length} 个主题</span>
            </div>
          </div>
          <WordCloud words={view.topics.map((t) => ({ text: t.name, weight: t.count }))} />
        </div>

        <div className="card pad">
          <div className="card-h">
            <h3>作者榜</h3>
            <span className="sub">BY BOOKS</span>
            <div className="right">
              <span className="badge b-gray">{view.authors.length} 位</span>
            </div>
          </div>
          {view.authors.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--txt-3)' }}>还没有作者信息。</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {view.authors.slice(0, 7).map((a) => (
                <div
                  key={a.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '7px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {a.name}
                  </span>
                  <div
                    style={{ width: 84, height: 4, borderRadius: 2, background: 'rgba(52,44,30,.07)' }}
                  >
                    <i
                      style={{
                        display: 'block',
                        height: '100%',
                        borderRadius: 2,
                        background: 'var(--green)',
                        width: `${a.pct}%`,
                      }}
                    />
                  </div>
                  <span
                    style={{
                      fontFamily: 'var(--mono)',
                      fontSize: 10,
                      color: 'var(--txt-3)',
                      width: 44,
                      textAlign: 'right',
                    }}
                  >
                    {a.label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="reading" />

      <Modal
        open={editing}
        title="年度阅读目标"
        sub="READING GOAL"
        onClose={() => setEditing(false)}
        footer={
          <>
            <span className="hint">只存在这台设备</span>
            <div className="right">
              <button className="btn btn-sm" onClick={() => setEditing(false)}>
                取消
              </button>
              <button className="btn btn-sm btn-primary" onClick={saveGoal}>
                保存
              </button>
            </div>
          </>
        }
      >
        <label style={{ fontSize: 12, color: 'var(--txt-2)' }}>今年想读完</label>
        <div className="input-wrap" style={{ marginTop: 8 }}>
          <input
            className="input"
            type="number"
            min={1}
            max={200}
            value={draftGoal}
            onChange={(e) => setDraftGoal(Number(e.target.value))}
          />
          <span className="unit">本</span>
        </div>
      </Modal>

      <BookDetail
        open={detail !== null}
        onClose={() => {
          setDetail(null);
          setExtrasRev((n) => n + 1);
        }}
        bookKey={detail?.key ?? null}
        title={detail?.title ?? ''}
        author={detail?.author ?? ''}
        topics={detail?.topics ?? []}
        recordId={detail?.latestId ?? null}
        onOpenRecord={open}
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
      style={{ width: 9, height: 9 }}
    >
      <path d="M12 2l3 6.6 7 .8-5.2 4.7 1.5 7L12 17.6 5.7 21.1 7.2 14 2 9.4l7-.8z" />
    </svg>
  );
}

function buildView(records: RecordRow[], goal: number) {
  const reading = byDomain(records, 'reading')
    .slice()
    .sort((a, b) => occurredAt(a).getTime() - occurredAt(b).getTime());

  // 一本书可能被记过多次（想读 → 在读 → 读完），合成一张卡而不是三行
  const groups = new Map<string, Book>();

  for (const r of reading) {
    const p = payloadOf(r);
    const title = str(p, 'title') ?? r.title ?? '未命名';
    const author = str(p, 'author') ?? '佚名';
    const key = `${title}::${author}`;
    const at = occurredAt(r);

    const cur: Book = groups.get(key) ?? {
      key,
      title,
      author,
      status: 'want',
      pages: null,
      stars: null,
      topics: [],
      notes: [],
      firstAt: at,
      lastAt: at,
      days: null,
      latestId: r.id,
    };

    const status = str(p, 'status');
    if (status) cur.status = status;

    const pages = num(p, 'pages');
    if (pages !== null) cur.pages = pages;

    const rating = num(p, 'rating');
    if (rating !== null) cur.stars = rating;

    for (const t of (p.topics as string[] | undefined) ?? []) {
      if (!cur.topics.includes(t)) cur.topics.push(t);
    }

    const note = r.note ?? str(p, 'note');
    if (note && !cur.notes.includes(note)) cur.notes.push(note);

    if (at < cur.firstAt) cur.firstAt = at;
    if (at >= cur.lastAt) {
      cur.lastAt = at;
      cur.latestId = r.id;
    }

    groups.set(key, cur);
  }

  const books = [...groups.values()]
    .map((b) => ({
      ...b,
      days:
        b.lastAt.getTime() > b.firstAt.getTime()
          ? Math.max(1, Math.round((b.lastAt.getTime() - b.firstAt.getTime()) / 86400000))
          : null,
    }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());

  const finished = books.filter((b) => b.status === 'finished');
  const now = new Date();
  const year = now.getFullYear();
  const finishedThisYear = finished.filter((b) => b.lastAt.getFullYear() === year).length;
  const readingNow = books.filter((b) => b.status === 'reading');

  const counts: Record<string, number> = { all: books.length };
  for (const b of books) counts[b.status] = (counts[b.status] ?? 0) + 1;

  const topicCount = new Map<string, number>();
  for (const b of books) {
    for (const t of b.topics) topicCount.set(t, (topicCount.get(t) ?? 0) + 1);
  }
  const topics = [...topicCount.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const authorMap = new Map<string, { count: number; pages: number }>();
  for (const b of books) {
    if (b.author === '佚名') continue;
    const cur = authorMap.get(b.author) ?? { count: 0, pages: 0 };
    cur.count += 1;
    cur.pages += b.pages ?? 0;
    authorMap.set(b.author, cur);
  }
  const authorRows = [...authorMap.entries()].map(([name, v]) => ({ name, ...v }));
  // 都只有一本时按本数排会全员并列，改用页数才拉得开
  const byPages = authorRows.some((a) => a.pages > 0);
  const weight = (a: { count: number; pages: number }) => (byPages ? a.pages : a.count);
  const authorMax = Math.max(1, ...authorRows.map(weight));
  const authors = authorRows
    .sort((a, b) => weight(b) - weight(a))
    .map((a) => ({
      ...a,
      pct: (weight(a) / authorMax) * 100,
      label: byPages ? `${a.pages} 页` : `${a.count} 本`,
    }));

  const rated = books.filter((b) => b.stars !== null && b.stars > 0);

  // 年度进度与预测
  const monthsIn = now.getMonth() + 1;
  const progress = Math.min(1, finishedThisYear / goal);
  const remaining = Math.max(0, goal - finishedThisYear);
  const pace = finishedThisYear / monthsIn;
  const projected = Math.round(pace * 12);

  let paceLine: string;
  if (remaining === 0) {
    paceLine = `已经达标，按现在的速度年底大约 ${Math.max(finishedThisYear, projected)} 本。`;
  } else if (monthsIn >= 12) {
    paceLine = `今年还剩不到一个月，离目标差 ${remaining} 本。`;
  } else {
    const need = Math.ceil((remaining / (12 - monthsIn)) * 10) / 10;
    paceLine =
      projected >= goal
        ? `按现在的速度，年底大概 ${projected} 本，能达标。`
        : `按现在的速度，年底大概 ${projected} 本。想达标得每月多读 ${need} 本。`;
  }

  return {
    books,
    reading: readingNow,
    finished: finished.length,
    finishedThisYear,
    abandoned: counts.abandoned ?? 0,
    pages: Math.round(sumBy(books, (b) => b.pages)),
    topics,
    authors,
    avgRating:
      rated.length === 0 ? null : (sumBy(rated, (b) => b.stars) / rated.length).toFixed(1),
    finishRate: books.length === 0 ? 0 : Math.round((finished.length / books.length) * 100),
    counts,
    goal,
    goalLabel: String(goal),
    year,
    progress,
    remaining,
    paceLine,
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