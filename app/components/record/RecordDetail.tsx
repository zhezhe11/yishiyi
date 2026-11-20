'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { Modal } from '@/components/ui/Modal';
import Link from 'next/link';
import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { getRecord, updateRecord, softDeleteRecord } from '@/lib/db/records';
import {
  entitiesForRecord,
  linkRecordEntity,
  listEntitiesWithCounts,
  unlinkRecordEntity,
  type RecordEntityRow,
} from '@/lib/db/record-entities';
import { ENTITY_LABEL } from '@/lib/links/extract';
import { policyOf } from '@/lib/sensitivity/policy';
import { POLICY_VERSION } from '@/lib/sensitivity/policy';
import { evaluate } from '@/lib/sensitivity/evaluate';
import { redact } from '@/lib/redact';
import { kindLabel } from '@/lib/domain/kind-labels';
import { DOMAIN_META } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';
import type { FieldPolicy } from '@/lib/sensitivity/types';

/**
 * 记录详情 / 编辑 / 删除。
 *
 * 之前只有「增」——列表只能看，点不开也改不了。
 * 这个抽屉是「改」和「删」的唯一入口，任何列表里点一条记录就能打开。
 */

interface DetailApi {
  open: (recordId: string) => void;
}

const Ctx = createContext<DetailApi | null>(null);

export function RecordDetailProvider({ children }: { children: ReactNode }) {
  const [recordId, setRecordId] = useState<string | null>(null);

  const api = useMemo<DetailApi>(
    () => ({ open: (id: string) => setRecordId(id) }),
    [],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      {recordId ? (
        <RecordDetail id={recordId} onClose={() => setRecordId(null)} />
      ) : null}
    </Ctx.Provider>
  );
}

export function useRecordDetail(): DetailApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useRecordDetail 必须在 RecordDetailProvider 内使用');
  return ctx;
}

/* ------------------------------------------------------------------ */

function RecordDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, userId, refresh } = useStore();
  const toast = useToast();

  // 这条记录牵涉的实体（地点、人、书、技能…）
  const { data: linkedRows, reload: reloadLinked } = useAsyncData<RecordEntityRow[]>(
    `record-entities:${id}`,
    async () => {
      if (!db || !userId) return [];
      return entitiesForRecord(db, { userId, recordId: id });
    },
  );
  const linked = linkedRows ?? [];

  // 可选实体：给「＋ 关联」用 —— 只列已经存在的，不在这里新建
  const { data: allEntities } = useAsyncData<Array<{ id: string; name: string; type: string }>>(
    `record-entity-picker:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      const rows = await listEntitiesWithCounts(db, { userId });
      return rows.map((e) => ({ id: e.id, name: e.name, type: e.type }));
    },
  );

  const { data: record } = useAsyncData(`record:${id}`, async () => {
    if (!db || !userId) return null;
    return getRecord(db, { userId, id });
  });

  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 记录读回来之后填充表单
  useEffect(() => {
    if (!record) return;
    /* eslint-disable react-hooks/set-state-in-effect -- 表单从异步读回的记录初始化 */
    setTitle(record.title ?? '');
    setNote(record.note ?? '');
    setWhen(toLocalInput(record.occurred_at));
    setValues(flattenPayload(record.payload as Record<string, unknown>));
    setIsPrivate(record.private);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [record]);

  if (!record) {
    return (
      <Modal open onClose={onClose} title="记录">
        <div style={{ color: 'var(--txt-3)', fontSize: 13 }}>正在读取…</div>
      </Modal>
    );
  }

  const meta = DOMAIN_META[record.domain as keyof typeof DOMAIN_META];
  const fields = policyOf(record.domain as Parameters<typeof policyOf>[0]).fields.filter(
    (f) => f.path !== 'note' && f.path !== 'title' && f.path !== 'occurredAt',
  );

  async function save() {
    if (!db || !userId) return;
    setBusy(true);
    try {
      const payload = unflattenPayload(fields, values);

      // 内容改过就要重新评估敏感度 —— 不能沿用旧快照
      const scan = redact(
        [title, note, ...Object.values(values)].join(' '),
        { providerId: 'local' },
      );
      const verdict = evaluate({
        domain: record!.domain as Parameters<typeof evaluate>[0]['domain'],
        payload,
        note,
        source: { type: (record!.source as 'manual') ?? 'manual' },
        providerTier: 'trusted',
        redact: { counts: scan.counts, personCount: scan.personCount },
        isPrivate,
      });

      await updateRecord(db, {
        userId,
        id: record!.id,
        title: title.trim() || null,
        note: note.trim() || null,
        payload,
        occurredAt: when ? new Date(when) : undefined,
        private: isPrivate,
        verdict,
        policyVersion: POLICY_VERSION,
      });

      await refresh();
      toast.show('已保存');
      onClose();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!db || !userId) return;
    setBusy(true);
    try {
      await softDeleteRecord(db, { userId, id: record!.id });
      await refresh();
      toast.show('已删除');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={record.title ?? '未命名记录'}
      sub={`${meta?.label ?? record.domain} · ${kindLabel(record.kind)}`}
      width={620}
      footer={
        <>
          <button
            className="btn btn-sm"
            style={{ color: 'var(--red)', borderColor: 'rgba(228,115,106,.3)' }}
            onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
            disabled={busy}
          >
            {confirmDelete ? '再点一次确认删除' : '删除'}
          </button>
          <div className="right">
            {record.sensitivity ? (
              <span className="badge b-gray" style={{ marginRight: 8 }}>
                敏感度 {record.sensitivity} · {record.send_mode === 'none' ? '不外发' : '可外发'}
              </span>
            ) : null}
            <button className="btn" onClick={onClose}>
              关闭
            </button>
            <button className="btn btn-primary" onClick={save} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </>
      }
    >
      <div className="row-2">
        <div>
          <div className="field-l">标题</div>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <div className="field-l">时间</div>
          <input
            className="input"
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </div>
      </div>

      {fields.length > 0 ? (
        <div className="row-2">
          {fields.map((f) => (
            <div key={f.path}>
              <div className="field-l">{fieldLabel(f.path)}</div>
              {f.shape === 'enum' ? (
                <select
                  className="input"
                  value={values[f.path] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.path]: e.target.value }))}
                >
                  <option value="">—</option>
                  {(f.enumValues ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : f.shape === 'boolean' ? (
                <div className="seg">
                  <button
                    type="button"
                    className={values[f.path] === 'true' ? 'on' : ''}
                    onClick={() => setValues((v) => ({ ...v, [f.path]: 'true' }))}
                  >
                    是
                  </button>
                  <button
                    type="button"
                    className={values[f.path] === 'false' ? 'on' : ''}
                    onClick={() => setValues((v) => ({ ...v, [f.path]: 'false' }))}
                  >
                    否
                  </button>
                </div>
              ) : (
                <div className="input-wrap">
                  <input
                    className="input"
                    inputMode={f.shape === 'number' || f.shape === 'money' ? 'decimal' : 'text'}
                    value={values[f.path] ?? ''}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [f.path]: e.target.value }))
                    }
                  />
                  {f.unit ? <span className="unit">{f.unit}</span> : null}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}

      <div>
        <div className="field-l">备注</div>
        <textarea
          className="input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="记点什么…"
        />
      </div>

      <div>
        <div className="field-l">关联</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {linked.map((e) => (
            <span key={`${e.id}-${e.role}`} className="link-chip with-x">
              <Link href={`/entities?id=${e.id}`} onClick={onClose}>
                <span className="k">
                  {ENTITY_LABEL[e.type as keyof typeof ENTITY_LABEL] ?? e.type}
                </span>
                {e.name}
              </Link>
              <button
                type="button"
                aria-label={`取消关联 ${e.name}`}
                title="取消这条关联（不会删除东西本身）"
                onClick={async () => {
                  if (!db || !userId || !id) return;
                  await unlinkRecordEntity(db, { userId, recordId: id, entityId: e.id });
                  await reloadLinked();
                }}
              >
                ×
              </button>
            </span>
          ))}

          <select
            className="link-add"
            value=""
            onChange={async (ev) => {
              if (!db || !userId || !id || !ev.target.value) return;
              await linkRecordEntity(db, { userId, recordId: id, entityId: ev.target.value });
              await reloadLinked();
            }}
            aria-label="关联到已有对象"
          >
            <option value="">＋ 关联…</option>
            {(allEntities ?? [])
              .filter((e) => !linked.some((l) => l.id === e.id))
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {ENTITY_LABEL[e.type as keyof typeof ENTITY_LABEL] ?? e.type}：{e.name}
                </option>
              ))}
          </select>
        </div>
        <p style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 6 }}>
          点名称看它出现在哪些记录里；× 只断开关联，不删除东西本身
        </p>
      </div>

      <label
        className="card pad"
        style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '10px 12px' }}
      >
        <input
          type="checkbox"
          checked={isPrivate}
          onChange={(e) => setIsPrivate(e.target.checked)}
        />
        <span style={{ fontSize: 13 }}>这条永远不外发</span>
        <span style={{ fontSize: 11, color: 'var(--txt-3)', marginLeft: 'auto' }}>
          <Icon name="lock" size={11} /> 标记后不会进入任何模型调用
        </span>
      </label>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */

function fieldLabel(path: string): string {
  const map: Record<string, string> = {
    sport: '运动类型', distanceKm: '距离', durationMin: '时长', rpe: '强度',
    isPb: 'PR', weightKg: '体重', bodyFatPct: '体脂率', restingHr: '静息心率',
    mood: '情绪', sleepHours: '睡眠', sleepQuality: '睡眠质量', energy: '精力',
    stress: '压力', name: '名称', category: '类别', level: '熟练度',
    source: '来源', topicPath: '主题路径', progress: '进度', author: '作者',
    status: '状态', rating: '评分', pages: '页数', place: '地点',
    country: '国家', placeType: '地点类型', purpose: '目的', days: '停留天数',
    cost: '花费', tags: '标签', highlight: '推荐', avoid: '避雷',
    personName: '对方', relation: '关系', activity: '活动',
    scope: '作用域', horizon: '时间跨度', confidence: '把握度',
    visible: '公开', workType: '类型', type: '类型', amount: '金额',
    currency: '币种', account: '账户', goalType: '目标类型', target: '目标值',
    unit: '单位', dueDate: '截止日期', cadence: '频率', url: '链接',
    publishedAt: '发布日期', track: '轨道', stageTitle: '阶段名称', role: '角色',
    org: '单位', startDate: '开始日期', endDate: '结束日期', isCurrent: '是否当前',
    detail: '详情', evidence: '证据', topics: '主题', implication: '对我的影响',
  };
  return map[path] ?? path;
}

function toLocalInput(v: unknown): string {
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** payload 拍平成 string 表单值 */
function flattenPayload(p: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) out[k] = v.join(', ');
    else out[k] = String(v);
  }
  return out;
}

/** 表单值转回 payload —— 按字段类型转，空的直接不写 */
function unflattenPayload(
  fields: FieldPolicy[],
  values: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = values[f.path];
    if (raw === undefined || raw === '') continue;
    switch (f.shape) {
      case 'number':
      case 'money': {
        const n = Number(String(raw).replace(/[^\d.\-]/g, ''));
        if (Number.isFinite(n)) out[f.path] = n;
        break;
      }
      case 'boolean':
        out[f.path] = raw === 'true';
        break;
      case 'array':
        out[f.path] = String(raw)
          .split(/[,;、]/)
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      default:
        out[f.path] = raw;
    }
  }
  return out;
}

export type { RecordRow };