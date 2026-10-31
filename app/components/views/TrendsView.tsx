'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import {
  byDomain,
  fmtDay,
  newestFirst,
  num,
  occurredAt,
  payloadOf,
  str,
} from '@/lib/local/derive';
import {
  TREND_HORIZON,
  TREND_SCOPE,
  TREND_STATUS,
} from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

export default function TrendsView() {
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
            新建趋势
          </button></div>

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="tile">
          <div className="tile-k">追踪中</div>
          <div className="tile-v">
            <strong>{view.tracking.length}</strong>
            <span>条</span>
          </div>
          <div className="tile-d dim">
            社会 {view.byScope.society} · 个人 {view.byScope.personal}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">已验证</div>
          <div className="tile-v">
            <strong>{view.confirmed.length}</strong>
            <span>条</span>
          </div>
          <div className="tile-d up">
            {view.hitRate === null ? '还没有结论' : `命中率 ${view.hitRate}%`}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">最近更新</div>
          <div className="tile-v">
            <strong style={{ fontSize: 19, letterSpacing: 0 }}>
              {view.lastUpdate ?? '—'}
            </strong>
          </div>
          <div className="tile-d dim">{view.lastTitle ?? '还没有记录'}</div>
        </div>
      </div>

      {view.tracking.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有在追踪的趋势。写一条「我觉得会怎样」，过几个月回来验证。
        </div>
      ) : (
        <div className="cols-2b">
          {view.tracking.map((t) => (
            <div className="trend" key={t.id} onClick={() => open(t.id)} style={{ cursor: 'pointer' }}>
              <div className="trend-h">
                <h4>{t.title}</h4>
                <div className="right">
                  <span
                    className={`badge ${t.scope === 'personal' ? 'b-purple' : 'b-blue'}`}
                  >
                    {TREND_SCOPE[t.scope] ?? t.scope}
                  </span>
                  <span className="badge b-gray">
                    {TREND_HORIZON[t.horizon] ?? t.horizon}
                  </span>
                </div>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: 6,
                  fontFamily: 'var(--mono)',
                  fontSize: 10,
                  color: 'var(--txt-3)',
                }}
              >
                <span>{fmtDay(t.at).replace(' ', '.')}</span>
                <span>·</span>
                <span>状态：{TREND_STATUS[t.status] ?? t.status}</span>
                {t.confidence !== null ? (
                  <>
                    <span>·</span>
                    <span>把握度 {t.confidence}%</span>
                  </>
                ) : null}
              </div>

              <div className="trend-grid">
                <div className="box now">
                  <div className="k">记录</div>
                  <div className="v">{t.detail || '还没有补充描述'}</div>
                </div>
                <div className="box goal">
                  <div className="k">对我意味着</div>
                  <div className="v">{t.implication || '还没有写影响'}</div>
                </div>
              </div>

              {t.confidence !== null ? (
                <div className="progress-line" style={{ marginTop: 12 }}>
                  <i style={{ width: `${Math.min(100, t.confidence)}%` }} />
                </div>
              ) : null}

              <div className="nodes">
                <div className="node done">
                  <i className="d" />
                  <span>{t.atLabel}</span>
                  <i className="line" />
                </div>
                <div className="node cur">
                  <i className="d" />
                  <span>今天</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-title">
        Archive <span className="link">全部 {view.all.length} 条 →</span>
      </div>
      <div className="card" style={{ padding: '4px 16px' }}>
        {view.archive.length === 0 ? (
          <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '12px 0' }}>
            还没有已验证或已放弃的条目。
          </p>
        ) : (
          view.archive.map((t) => (
            <div
              className="tl-row"
              key={t.id}
              style={{ gridTemplateColumns: '88px 1fr 90px 1fr 70px' }}
            >
              <span className="date">{t.atLabel}</span>
              <span className="name">{t.title}</span>
              <span>
                <span
                  className={`badge ${t.status === 'confirmed' ? 'b-green' : 'b-gray'}`}
                >
                  {TREND_STATUS[t.status] ?? t.status}
                </span>
              </span>
              <span className="desc">{t.implication || t.detail || '—'}</span>
              <span className="date" style={{ textAlign: 'right' }}>
                {TREND_SCOPE[t.scope] ?? t.scope}
              </span>
            </div>
          ))
        )}
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="trend" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function buildView(records: RecordRow[]) {
  const all = newestFirst(byDomain(records, 'trend')).map((r) => {
    const p = payloadOf(r);
    const at = occurredAt(r);
    return {
      id: r.id,
      title: r.title ?? str(p, 'title') ?? '未命名趋势',
      scope: str(p, 'scope') ?? 'society',
      horizon: str(p, 'horizon') ?? 'mid',
      status: str(p, 'status') ?? 'tracking',
      confidence: num(p, 'confidence'),
      implication: str(p, 'implication') ?? '',
      detail: str(p, 'detail') ?? r.note ?? '',
      at,
      atLabel: `${at.getFullYear()}.${String(at.getMonth() + 1).padStart(2, '0')}.${String(at.getDate()).padStart(2, '0')}`,
    };
  });

  const tracking = all.filter((t) => t.status === 'tracking');
  const confirmed = all.filter((t) => t.status === 'confirmed');
  const archive = all.filter((t) => t.status !== 'tracking');

  const byScope = {
    society: tracking.filter((t) => t.scope === 'society').length,
    personal: tracking.filter((t) => t.scope === 'personal').length,
  };

  const concluded = confirmed.length + all.filter((t) => t.status === 'dropped').length;
  const hitRate =
    concluded === 0 ? null : Math.round((confirmed.length / concluded) * 100);

  return {
    all,
    tracking,
    confirmed,
    archive,
    byScope,
    hitRate,
    lastUpdate: all[0]
      ? `${String(all[0].at.getMonth() + 1).padStart(2, '0')}/${String(all[0].at.getDate()).padStart(2, '0')}`
      : null,
    lastTitle: all[0]?.title ?? null,
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>未来趋势</h1>
        <p>正在打开本地数据库…</p>
      </div>
    </div>
  );
}