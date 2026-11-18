'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { useAsyncData } from '@/lib/local/use-async';
import { occurredAt, relativeTime } from '@/lib/local/derive';
import { DOMAIN_META } from '@/lib/local/presentation';
import { kindLabel } from '@/lib/domain/kind-labels';
import type { Domain } from '@/lib/domain/types';
import type { RecordRow } from '@/lib/db/records';

/**
 * 全部记录 —— 「查」的入口。
 *
 * 之前记录只能在各域页面里被动看到，既不能搜也不能筛。
 * 这一页是唯一的全量索引：搜索、按域筛选、按时间范围筛，点开可改可删。
 */

const DOMAINS: Domain[] = [
  'state', 'body', 'sport', 'skill', 'stage', 'geo',
  'reading', 'finance', 'social', 'goal', 'work', 'trend',
];

const PAGE = 200;

const RANGES = [
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天' },
  { days: 365, label: '一年' },
  { days: 0, label: '全部' },
];

export default function RecordsPage() {
  const { records, status } = useStore();
  const { open } = useRecordDetail();

  const [q, setQ] = useState('');
  const [domain, setDomain] = useState<Domain | 'all'>('all');
  const [days, setDays] = useState(90);
  const [limit, setLimit] = useState(PAGE);
  const searchRef = useRef<HTMLInputElement | null>(null);
  // 输入框跟手，过滤慢半拍 —— 几千条时每敲一个字都同步重筛会卡键盘
  const kwDeferred = useDeferredValue(q);

  // 「/」或 Ctrl/Cmd + K 直接跳到搜索框
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 每条记录的搜索文本只算一次，不在每次敲键时重新遍历 payload
  const index = useMemo(() => new Map(records.map((r) => [r.id, haystack(r)])), [records]);
  // "现在"在挂载后取 —— 预渲染阶段读时间会被 Next 拦下
  const { data: nowMs } = useAsyncData('records-now', async () => Date.now());
  const now = nowMs ?? 0;

  const results = useMemo(() => {
    const kw = kwDeferred.trim().toLowerCase();
    const from = days === 0 || now === 0 ? 0 : now - days * 86_400_000;

    return records
      .filter((r) => occurredAt(r).getTime() >= from)
      .filter((r) => domain === 'all' || r.domain === domain)
      .filter((r) => {
        if (!kw) return true;
        return (index.get(r.id) ?? '').includes(kw);
      })
      .sort((a, b) => occurredAt(b).getTime() - occurredAt(a).getTime());
  }, [records, index, kwDeferred, domain, days, now]);

  // 换了筛选条件就回到第一页
  const filterKey = `${kwDeferred}|${domain}|${days}`;
  const [seenKey, setSeenKey] = useState(filterKey);
  if (seenKey !== filterKey) {
    setSeenKey(filterKey);
    setLimit(PAGE);
  }

  if (status !== 'ready') {
    return (
      <div className="page-head">
        <div>
          <h1>全部记录</h1>
          <p>正在打开数据库…</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>全部记录</h1>
          <p>搜、筛、点开就能改 —— 这是你所有数据的总索引</p>
        </div>
        <div className="actions">
          <span className="badge b-gray">共 {records.length} 条</span>
        </div>
      </div>

      <div className="card pad">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <div className="input-wrap" style={{ flex: 1, minWidth: 220 }}>
            <input
              className="input"
              ref={searchRef}
              placeholder="搜标题、备注、标签…  按 / 快速定位"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button
                className="unit"
                onClick={() => setQ('')}
                aria-label="清空搜索"
                style={{ cursor: 'pointer' }}
              >
                ×
              </button>
            ) : null}
          </div>
          <div className="seg" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {RANGES.map((r) => (
              <button
                key={r.days}
                className={days === r.days ? 'on' : ''}
                onClick={() => setDays(r.days)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="chips" style={{ marginTop: 10 }}>
          <button
            className={`chip${domain === 'all' ? ' on' : ''}`}
            onClick={() => setDomain('all')}
          >
            全部
          </button>
          {DOMAINS.map((d) => (
            <button
              key={d}
              className={`chip${domain === d ? ' on' : ''}`}
              onClick={() => setDomain(d)}
            >
              {DOMAIN_META[d].label}
            </button>
          ))}
        </div>
      </div>

      <div className="section-title">
        结果 <span className="link">{results.length} 条</span>
      </div>

      <div className="card pad" style={{ padding: '6px 8px' }}>
        {results.length === 0 ? (
          <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '16px 8px' }}>
            没有匹配的记录。换个关键词，或者把时间范围放宽。
          </p>
        ) : (
          <div className="acts">
            {results.slice(0, limit).map((r) => {
              const meta = DOMAIN_META[r.domain as Domain];
              return (
                <div
                  className="act"
                  key={r.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => open(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open(r.id);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <i className="act-dot" style={{ background: meta?.dot ?? 'var(--txt-3)' }} />
                  <div className="act-txt">
                    <b>{r.title ?? '未命名'}</b>
                    {r.note ? ` · ${truncate(r.note, 40)}` : ''}
                  </div>
                  <span className="act-tag">
                    {meta?.label ?? r.domain} · {kindLabel(r.kind)}
                  </span>
                  <span className="act-time">{relativeTime(occurredAt(r))}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {results.length > limit ? (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
          <button className="btn btn-sm" onClick={() => setLimit((n) => n + PAGE)}>
            再显示 {Math.min(PAGE, results.length - limit)} 条（还有 {results.length - limit} 条）
          </button>
        </div>
      ) : null}

      <p
        style={{
          fontSize: 12,
          color: 'var(--txt-3)',
          marginTop: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <Icon name="check" size={12} />
        点任意一条可以编辑或删除
      </p>
    </>
  );
}

/** 标题 + 备注 + payload 里的字符串，一起参与搜索 */
function haystack(r: RecordRow): string {
  const parts: string[] = [r.title ?? '', r.note ?? '', r.domain, r.kind];
  collect(r.payload, parts);
  return parts.join(' ').toLowerCase();
}

function collect(v: unknown, out: string[]): void {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collect(x, out));
  else if (v && typeof v === 'object') {
    Object.values(v as Record<string, unknown>).forEach((x) => collect(x, out));
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}