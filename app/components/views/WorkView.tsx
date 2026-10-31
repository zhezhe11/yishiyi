'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { byDomain, newestFirst, occurredAt, payloadOf, relativeTime, str } from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

const WORK_TYPE: Record<string, string> = {
  article: '文章',
  code: '代码',
  talk: '演讲',
  certificate: '证书',
  course: '课程',
  project: '项目',
};

export default function WorkView() {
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
            加一件作品
          </button></div>

      <div className="tiles">
        <div className="tile">
          <div className="tile-k">作品总数</div>
          <div className="tile-v">
            <strong>{view.all.length}</strong>
            <span>件</span>
          </div>
          <div className="tile-d dim">共 {view.types.length} 类</div>
        </div>
        <div className="tile">
          <div className="tile-k">今年新增</div>
          <div className="tile-v">
            <strong>{view.thisYear}</strong>
            <span>件</span>
          </div>
          <div className="tile-d dim">{new Date().getFullYear()} 年</div>
        </div>
        <div className="tile">
          <div className="tile-k">公开</div>
          <div className="tile-v">
            <strong>{view.publicCount}</strong>
            <span>件</span>
          </div>
          <div className="tile-d dim">{view.privateCount} 件未公开</div>
        </div>
        <div className="tile">
          <div className="tile-k">最近</div>
          <div className="tile-v">
            <strong style={{ fontSize: 17, letterSpacing: 0 }}>
              {view.recent[0] ? relativeTime(view.recent[0].at) : '—'}
            </strong>
          </div>
          <div className="tile-d dim">{view.recent[0]?.title ?? '还没有'}</div>
        </div>
      </div>

      {view.all.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有作品记录。
        </div>
      ) : (
        <div className="cols-3">
          {view.all.map((w) => (
            <div className="card pad" key={w.id} onClick={() => open(w.id)} style={{ cursor: 'pointer' }}>
              <div className="card-h">
                <h3 style={{ fontSize: 13 }}>{w.title}</h3>
                <div className="right">
                  <span className="badge b-blue">{WORK_TYPE[w.type] ?? w.type}</span>
                  {w.visible === false ? (
                    <span className="badge b-amber">未公开</span>
                  ) : null}
                </div>
              </div>
              {w.detail ? (
                <div style={{ fontSize: 11.5, color: 'var(--txt-2)', marginTop: 6, lineHeight: 1.7 }}>
                  {w.detail}
                </div>
              ) : null}
              <div className="rec-meta" style={{ marginTop: 10 }}>
                <span>{w.at.getFullYear()}.{String(w.at.getMonth() + 1).padStart(2, '0')}</span>
                {w.url ? (
                  <>
                    <span>·</span>
                    <a href={w.url} target="_blank" rel="noreferrer" style={{ color: 'var(--blue)' }}>
                      链接
                    </a>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="work" />
    </>
  );
}

function buildView(records: RecordRow[]) {
  const work = byDomain(records, 'work');
  const year = new Date().getFullYear();

  const all = newestFirst(work).map((r) => {
    const p = payloadOf(r);
    return {
      id: r.id,
      title: r.title ?? str(p, 'title') ?? '未命名作品',
      type: str(p, 'workType') ?? 'project',
      url: str(p, 'url'),
      visible: p.visible as boolean | undefined,
      detail: str(p, 'detail') ?? r.note ?? null,
      at: occurredAt(r),
    };
  });

  return {
    all,
    recent: all.slice(0, 5),
    types: [...new Set(all.map((w) => w.type))],
    thisYear: all.filter((w) => w.at.getFullYear() === year).length,
    publicCount: all.filter((w) => w.visible !== false).length,
    privateCount: all.filter((w) => w.visible === false).length,
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>作品</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}