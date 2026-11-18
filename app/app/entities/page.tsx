'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Graph3D } from '@/components/graph/Graph3D';
import { Journal } from '@/components/graph/Journal';
import { loadGraphInput } from '@/lib/db/graph';
import { listJournal, type JournalRow } from '@/lib/db/journal';
import { buildGraph, type GraphData, type GraphNode } from '@/lib/graph/build';

import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { useRecordDetail } from '@/components/record/RecordDetail';
import {
  getEntityById,
  listEntitiesWithCounts,
  recordsForEntity,
  type EntityWithCount,
} from '@/lib/db/record-entities';
import { relatedEntities } from '@/lib/db/entities';
import { listCorrelations, type CorrelationRow } from '@/lib/db/correlations';
import { ENTITY_LABEL } from '@/lib/links/extract';
import { DOMAIN_META } from '@/lib/local/presentation';
import { fmtDay, occurredAt } from '@/lib/local/derive';
import type { EntityType } from '@/lib/domain/types';
import type { RecordRow } from '@/lib/db/records';
import type { EntityRow } from '@/lib/db/entities';

const REL_LABEL: Record<string, string> = {
  evidence: '作为证据',
  works_at: '就职于',
  studied_at: '就读于',
  mentor: '师从',
  located_in: '位于',
  related: '相关',
};

const TYPE_ORDER: EntityType[] = ['place', 'person', 'book', 'skill', 'project', 'company', 'school', 'topic'];

/** 指标键 → 中文。对比台存的键形如 state.sleep / sport.duration_min */
const METRIC_TEXT: Record<string, string> = {
  'state.sleep': '睡眠',
  'state.mood': '情绪',
  'state.energy': '精力',
  'state.stress': '压力',
  'sport.duration_min': '训练时长',
  'sport.distance_km': '训练距离',
  'body.weight': '体重',
  'reading.pages': '阅读页数',
  'reading.count': '读完本数',
  'finance.amount': '金额',
  'work.count': '作品数',
};

function metricText(key: string): string {
  if (METRIC_TEXT[key]) return METRIC_TEXT[key];
  const [domain, ...rest] = key.split('.');
  const label = DOMAIN_META[domain as keyof typeof DOMAIN_META]?.label ?? domain;
  return rest.length ? `${label} ${rest.join('.')}` : key;
}

export default function EntitiesPage() {
  const { db, userId, status, records } = useStore();
  const { open } = useRecordDetail();
  const router = useRouter();

  const [id, setId] = useState<string | null>(null);
  // 日记写入 / 删除后让图和列表一起刷新
  const [rev, setRev] = useState(0);
  const bump = useCallback(() => setRev((n) => n + 1), []);
  const [journalFilter, setJournalFilter] = useState<{ id: string; name: string } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  const { data: graph } = useAsyncData<GraphData | null>(
    // records.length 进 key：别处新增记录后回到这里，图也是新的
    `graph:${userId ?? ''}:${rev}:${records.length}`,
    async () => {
      if (!db || !userId) return null;
      return buildGraph(await loadGraphInput(db, { userId }));
    },
  );

  const { data: journal } = useAsyncData<JournalRow[]>(
    `journal:${userId ?? ''}:${rev}:${journalFilter?.id ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      return listJournal(db, { userId, entityId: journalFilter?.id ?? null });
    },
  );

  const scrollToJournal = (entryId?: string) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(entryId ? `journal-${entryId}` : 'journal');
      el?.scrollIntoView({ behavior: 'smooth', block: entryId ? 'center' : 'start' });
    });
  };

  /** 点关系网的节点 / 日记里的链接：有板块就进板块，没有就看提到它的日记 */
  const openNode = (node: Pick<GraphNode, 'id' | 'kind' | 'label' | 'href'>) => {
    if (node.kind === 'journal') {
      const entryId = node.id.replace(/^j:/, '');
      setJournalFilter(null);
      setFlashId(entryId);
      scrollToJournal(entryId);
      return;
    }
    if (node.href) {
      router.push(node.href);
      return;
    }
    setJournalFilter({ id: node.id, name: node.label });
    scrollToJournal();
  };

  const openEntityFromJournal = (e: { id: string; name: string; type: string }) => {
    const node = graph?.nodes.find((n) => n.id === e.id);
    openNode(node ?? { id: e.id, kind: 'entity', label: e.name, href: null });
  };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('id');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
    if (q) setId(q);
  }, []);

  const { data: all } = useAsyncData<EntityWithCount[]>(
    `entities:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      return listEntitiesWithCounts(db, { userId });
    },
  );

  // 分组要在提前 return 之前算 —— 否则 id 变化时 hook 顺序会错位
  const groups = useMemo(() => {
    const list = all ?? [];
    return TYPE_ORDER.map((type) => ({
      type,
      items: list.filter((e) => e.type === type),
    })).filter((g) => g.items.length > 0);
  }, [all]);

  const { data: corr } = useAsyncData<CorrelationRow[]>(
    `correlations:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      return listCorrelations(db, { userId, limit: 10 });
    },
  );

  if (status !== 'ready') {
    return (
      <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        正在打开数据库…
      </div>
    );
  }

  if (id) return <EntityDetail id={id} onBack={() => setId(null)} onOpenRecord={open} />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>关联</h1>
          <p>记录和日记里提到的东西连成一张网。拖动旋转，点一个节点直接进它所在的板块。</p>
        </div>
      </div>

      {graph && graph.nodes.length > 0 ? (
        <div className="card graph-card">
          <Graph3D data={graph} height={480} onNodeClick={openNode} describe={describeNode} />
          <div className="graph-legend">
            <span>
              <i className="big" />
              板块
            </span>
            <span>
              <i />
              记录里提到的东西（颜色 = 所属板块）
            </span>
            <span>
              <i style={{ background: '#C9A464' }} />
              关键词
            </span>
            <span>
              <i className="small" style={{ background: '#A6B1AB' }} />
              日记
            </span>
            <span className="graph-count">
              {graph.nodes.length} 个节点 · {graph.links.length} 条连接
            </span>
          </div>
        </div>
      ) : (
        <div className="card pad">
          <p style={{ fontSize: 13, color: 'var(--txt-3)', lineHeight: 1.8 }}>
            关系网还是空的。记录里写了城市、人名、书名、技能名，或者在下面的日记里提到它们，
            这里就会长出节点 —— 同名会自动合并。
          </p>
        </div>
      )}

      <Journal
        entries={journal ?? []}
        filter={journalFilter}
        highlightId={flashId}
        onClearFilter={() => setJournalFilter(null)}
        onChanged={bump}
        onOpenEntity={openEntityFromJournal}
      />

      {(all ?? []).length === 0 ? null : (
        groups.map((g) => (
          <div key={g.type} style={{ marginBottom: 18 }}>
            <div className="section-title">
              {ENTITY_LABEL[g.type]}
              <span className="link">{g.items.length}</span>
            </div>
            <div className="entity-grid">
              {g.items.map((e) => (
                <button key={e.id} className="entity-card" onClick={() => setId(e.id)}>
                  <b>{e.name}</b>
                  <span>{e.records} 条记录</span>
                </button>
              ))}
            </div>
          </div>
        ))
      )}

      {(corr ?? []).length > 0 ? (
        <div style={{ marginTop: 10 }}>
          <div className="section-title">
            指标之间的关系
            <span className="link">{(corr ?? []).length}</span>
          </div>
          <div className="card pad">
            <p style={{ fontSize: 12, color: 'var(--txt-3)', marginBottom: 10, lineHeight: 1.7 }}>
              在对比台算过的关系存在这里 —— 关掉页面也还在。样本少于 7 天的不存。
            </p>
            {(corr ?? []).map((c) => {
              const strong = Math.abs(c.r) >= 0.5;
              return (
                <div className="corr-row" key={`${c.metric_a}-${c.metric_b}-${c.lag_days}`}>
                  <span className="m">{metricText(c.metric_a)}</span>
                  <span className={`r${strong ? ' strong' : ''}`}>
                    {c.r >= 0 ? '+' : ''}
                    {c.r.toFixed(2)}
                  </span>
                  <span className="m">{metricText(c.metric_b)}</span>
                  <span className="meta">
                    滞后 {c.lag_days} 天 · 样本 {c.n} 天
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** 悬停提示的第二行 —— 让人点之前就知道会去哪 */
function describeNode(node: GraphNode): string {
  if (node.kind === 'journal') return '点击查看这篇日记';
  const where = node.domain ? DOMAIN_META[node.domain]?.label : null;
  if (node.kind === 'hub') return `点击进入「${node.label}」`;
  const type = ENTITY_LABEL[node.type as EntityType] ?? node.type;
  return where && node.href ? `${type} · 点击进入「${where}」` : `${type} · 点击看提到它的日记`;
}
/* ------------------------------------------------------------------ */

function EntityDetail({
  id,
  onBack,
  onOpenRecord,
}: {
  id: string;
  onBack: () => void;
  onOpenRecord: (recordId: string) => void;
}) {
  const { db, userId } = useStore();

  const { data: entity } = useAsyncData<EntityRow | null>(
    `entity:${id}`,
    async () => {
      if (!db || !userId) return null;
      return getEntityById(db, { userId, id });
    },
  );

  const { data: records } = useAsyncData<Array<RecordRow & { role: string }>>(
    `entity-records:${id}`,
    async () => {
      if (!db || !userId) return [];
      return recordsForEntity(db, { userId, entityId: id });
    },
  );

  const { data: related } = useAsyncData<Array<EntityRow & { rel: string; weight: number }>>(
    `entity-related:${id}`,
    async () => {
      if (!db || !userId) return [];
      return relatedEntities(db, { entityId: id });
    },
  );

  const list = records ?? [];
  const type = (entity?.type ?? '') as EntityType;

  return (
    <>
      <div className="page-head">
        <div>
          <button className="btn btn-sm" onClick={onBack}>
            ← 全部关联
          </button>
          <h1 style={{ marginTop: 10 }}>
            {entity?.name ?? '…'}
            <span className="badge b-gray" style={{ marginLeft: 10, verticalAlign: 'middle' }}>
              {ENTITY_LABEL[type] ?? entity?.type}
            </span>
          </h1>
          <p>出现在 {list.length} 条记录里</p>
        </div>
      </div>

      <div className="card pad">
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>提到它的记录</h3>
        </div>

        {list.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--txt-3)' }}>还没有记录提到它。</p>
        ) : (
          <div className="acts" style={{ margin: '0 -6px' }}>
            {list.map((r) => {
              const meta = DOMAIN_META[r.domain as keyof typeof DOMAIN_META];
              return (
                <div
                  className="rec"
                  key={r.id}
                  onClick={() => onOpenRecord(r.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <div className="rec-date">
                    <b>{occurredAt(r).getDate()}</b>
                    {occurredAt(r).getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">{r.title ?? '未命名'}</div>
                    {r.note ? <div className="rec-note">{r.note}</div> : null}
                    <div className="rec-meta">
                      <span className="badge b-gray">{meta?.short ?? r.domain}</span>
                      <span>{fmtDay(occurredAt(r))}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {(related ?? []).length > 0 ? (
        <div className="card pad" style={{ marginTop: 16 }}>
          <div className="card-h" style={{ marginBottom: 10 }}>
            <h3>它的邻居</h3>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(related ?? []).map((e) => (
              <Link key={`${e.id}-${e.rel}`} href={`/entities?id=${e.id}`} className="link-chip">
                <span className="k">{REL_LABEL[e.rel] ?? e.rel}</span>
                {e.name}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
