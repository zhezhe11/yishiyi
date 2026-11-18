'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { byDomain, newestFirst, num, occurredAt, payloadOf, relativeTime, str } from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

export default function GoalView() {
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
            新建目标
          </button></div>

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="tile">
          <div className="tile-k">进行中</div>
          <div className="tile-v">
            <strong>{view.active.length}</strong>
            <span>个</span>
          </div>
          <div className="tile-d dim">共 {view.all.length} 条目标记录</div>
        </div>
        <div className="tile">
          <div className="tile-k">本月打卡</div>
          <div className="tile-v">
            <strong>{view.monthCheckins}</strong>
            <span>次</span>
          </div>
          <div className="tile-d dim">习惯类记录</div>
        </div>
        <div className="tile">
          <div className="tile-k">最近更新</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.recent[0] ? relativeTime(view.recent[0].lastAt) : '—'}
            </strong>
          </div>
          <div className="tile-d dim">{view.recent[0]?.title ?? '还没有'}</div>
        </div>
      </div>

      {view.active.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有目标。定一个具体的、能验证的 —— 比如「每周跑三次」。
        </div>
      ) : (
        <div className="cols-2">
          {view.active.map((g) => (
            <div className="card pad" key={g.id}>
              <div className="card-h">
                <h3>{g.title}</h3>
                <span className={`badge ${g.type === 'habit' ? 'b-green' : 'b-blue'}`}>
                  {g.type === 'habit' ? '习惯' : '目标'}
                </span>
                {g.cadence ? <span className="badge b-gray">{cadenceLabel(g.cadence)}</span> : null}
              </div>

              <div className="goal-bar" style={{ marginTop: 10 }}>
                <div
                  style={{
                    height: 6,
                    borderRadius: 99,
                    background: 'var(--panel-3)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${g.progress}%`,
                      height: '100%',
                      background: 'linear-gradient(90deg,var(--blue),var(--green))',
                    }}
                  />
                </div>
              </div>

              <div className="pr-card" style={{ marginTop: 12 }}>
                <div className="kv">目标值<b>{g.target ?? '—'}{g.unit ?? ''}</b></div>
                <div className="kv">截止<b>{g.dueDate ?? '未设'}</b></div>
                <div className="kv">最近<b>{relativeTime(g.lastAt)}</b></div>
              </div>

              {g.note ? (
                <div style={{ fontSize: 11.5, color: 'var(--txt-2)', marginTop: 10, lineHeight: 1.7 }}>
                  {g.note}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <div className="section-title">Recent</div>
      <div className="card pad" style={{ padding: '16px 20px 6px' }}>
        <div className="acts" style={{ margin: '0 -6px' }}>
          {view.recent.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有记录。</p>
          ) : (
            view.recent.map((r) => {
              const p = payloadOf(r.record);
              return (
                <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                  <div className="rec-date">
                    <b>{r.lastAt.getDate()}</b>
                    {r.lastAt.getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {r.title ?? str(p, 'title')}
                      <span className="badge b-gray">
                        {r.record.kind === 'habit_checkin' ? '打卡' : '目标'}
                      </span>
                    </div>
                    {r.note ? <div className="rec-note">{r.note}</div> : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="goal" />
    </>
  );
}

function cadenceLabel(c: string): string {
  return { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年', once: '一次' }[c] ?? c;
}

function buildView(records: RecordRow[]) {
  const goals = byDomain(records, 'goal');
  const now = new Date();

  const all = newestFirst(goals).map((r) => {
    const p = payloadOf(r);
    return {
      id: r.id,
      title: r.title ?? str(p, 'title') ?? '未命名目标',
      type: str(p, 'goalType') ?? 'goal',
      target: num(p, 'target'),
      unit: str(p, 'unit'),
      dueDate: str(p, 'dueDate'),
      cadence: str(p, 'cadence'),
      note: r.note ?? null,
      lastAt: occurredAt(r),
      progress: 0,
      record: r,
    };
  });

  // 进度：用同名的 habit_checkin 条数 / 目标值估算
  const checkins = all.filter((g) => g.record.kind === 'habit_checkin');
  for (const g of all) {
    const related = checkins.filter((c) => c.title === g.title).length;
    g.progress =
      g.target && g.target > 0
        ? Math.min(100, Math.round((related / g.target) * 100))
        : related > 0
          ? Math.min(100, related * 10)
          : 0;
  }

  return {
    all,
    active: all.filter((g) => g.record.kind !== 'habit_checkin'),
    recent: all.slice(0, 10),
    monthCheckins: checkins.filter((g) => {
      const d = g.lastAt;
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).length,
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>目标与习惯</h1>
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}