'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import {
  addTodo,
  deleteTodo,
  listTodos,
  type TodoRow,
} from '@/lib/db/todos';
import { completeTodo, undoTodo, recordTargetFor } from '@/lib/local/todo-actions';
import { idleDays as daysSince, splitByAge } from '@/lib/local/todo-age';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import { DOMAIN_META, labelOf } from '@/lib/local/presentation';
import { policyOf } from '@/lib/sensitivity/policy';
import { kindLabel } from '@/lib/domain/kind-labels';

/**
 * 待办 —— 首页顶部。
 *
 * 一件待办可以归到某个模块，并预填字段（「跑步 5 公里」）。
 * 完成时写的是那个模块的记录，所以它会出现在模块页、时间轴和相关性分析里。
 * 没归模块的仍然写 goal —— 首页「其他」那一组。
 */

const COMMIT = 72;
/** 首页只露这么多，剩下的收起来 —— 待办攒多了不该把整页往下推 */
const OPEN_LIMIT = 8;
const DONE_LIMIT = 3;
/** 已完成的待办只在首页留最近这些天 —— 更早的还在库里，只是不占位置 */
const DONE_KEEP_DAYS = 7;
/** 超过这么多天没动的未完成待办，标「搁置」 */
const IDLE_DAYS = 7;
/** 超过这么多天没动，收进「更早」那组 */
const STALE_DAYS = 30;

const MODULE_OPTIONS = (Object.keys(DOMAIN_META) as Domain[]).map((d) => ({
  key: d,
  label: DOMAIN_META[d].label,
  dot: DOMAIN_META[d].dot,
}));

/** 这个模块能预填哪些数字字段 —— 只挑有指标意义的 */
function numericFieldsFor(domain: Domain) {
  return policyOf(domain)
    .fields.filter(
      (f) => (f.shape === 'number' || f.shape === 'money') && !f.path.includes('.'),
    )
    .slice(0, 3)
    .map((f) => ({ path: f.path, label: labelOf(domain, f.path), unit: f.unit ?? '' }));
}

export function TodoCard() {
  const { db, userId, add, refresh } = useStore();
  const toast = useToast();

  const [rev, setRev] = useState(0);
  const [draft, setDraft] = useState('');
  const [domain, setDomain] = useState<Domain | ''>('');
  const [kind, setKind] = useState('');
  const [prefill, setPrefill] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [showAllOpen, setShowAllOpen] = useState(false);
  const [showAllDone, setShowAllDone] = useState(false);
  const [staleOpen, setStaleOpen] = useState(false);

  // 渲染期读当前时间会被 Next 的预渲染拦下，挂载后再算「现在」
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载后才取「现在」，避免 SSR 与客户端不一致
    setNowMs(Date.now());
  }, []);

  const { data: todos } = useAsyncData<TodoRow[]>(
    `todos:${userId ?? ''}:${rev}`,
    async () => {
      if (!db || !userId) return [];
      return listTodos(db, { userId });
    },
  );

  // 本地副本：勾选、删除先改它，界面立刻变；落库在后台，失败再改回来。
  // 数据库那边读回来新结果时整份替换（React 的「随输入调整状态」写法）
  const [list, setList] = useState<TodoRow[]>([]);
  const [synced, setSynced] = useState<TodoRow[] | null>(null);
  if (todos && todos !== synced) {
    setSynced(todos);
    setList(todos);
  }
  const reload = useCallback(() => setRev((n) => n + 1), []);
  const patch = (id: string, next: Partial<TodoRow> | null) =>
    setList((prev) =>
      next === null
        ? prev.filter((x) => x.id !== id)
        : prev.map((x) => (x.id === id ? { ...x, ...next } : x)),
    );

  const deps = useMemo(
    () =>
      db && userId
        ? { db, userId, add, refresh }
        : null,
    [db, userId, add, refresh],
  );

  // 未完成按模块分组；没归模块的放最后
  const groups = useMemo(() => {
    const DAY = 86_400_000;
    const doneSince = nowMs === null ? null : nowMs - DONE_KEEP_DAYS * DAY;
    const staleBefore = nowMs === null ? null : nowMs - STALE_DAYS * DAY;

    const everyOpen = list.filter((t) => !t.done_at);
    const allDone = list.filter((t) => t.done_at);

    // 很久没动的未完成不进主列表，单独收在「更早」里
    const ageSplit =
      staleBefore === null
        ? { active: [] as TodoRow[], stale: [] as TodoRow[] }
        : splitByAge(everyOpen, nowMs!, STALE_DAYS);
    const openAll = ageSplit.active;
    const staleAll = ageSplit.stale;

    // 只留最近 7 天完成的；更早的收进「历史」，首页不显示
    const doneAll =
      doneSince === null
        ? []
        : allDone.filter((t) => t.done_at && new Date(t.done_at).getTime() >= doneSince);
    const open = showAllOpen ? openAll : openAll.slice(0, OPEN_LIMIT);
    const done = showAllDone ? doneAll : doneAll.slice(0, DONE_LIMIT);

    // 分组头部要显示这个模块的真实条数，而不是被截断后的条数
    const totalByDomain = new Map<string, number>();
    for (const t of everyOpen) {
      const key = t.domain ?? '';
      totalByDomain.set(key, (totalByDomain.get(key) ?? 0) + 1);
    }

    const byDomain = new Map<string, TodoRow[]>();
    for (const t of open) {
      const key = t.domain ?? '';
      const arr = byDomain.get(key) ?? [];
      arr.push(t);
      byDomain.set(key, arr);
    }

    const ordered = [...byDomain.entries()].sort((a, b) => {
      if (a[0] === '') return 1;
      if (b[0] === '') return -1;
      return 0;
    });

    return {
      ordered,
      done,
      staleAll,
      totalByDomain,
      openTotal: everyOpen.length,
      doneTotal: doneAll.length,
      doneArchive: allDone.length - doneAll.length,
    };
  }, [list, showAllOpen, showAllDone, nowMs]);

  async function create() {
    if (!db || !userId || !draft.trim()) return;
    setBusy(true);
    try {
      const payload: Record<string, number> = {};
      for (const [k, v] of Object.entries(prefill)) {
        const n = Number(v);
        if (v.trim() !== '' && Number.isFinite(n)) payload[k] = n;
      }

      await addTodo(db, {
        userId,
        title: draft,
        domain: domain || null,
        // 选了模块没选类型 → 用该域第一个
        kind: domain ? kind || DOMAIN_KINDS[domain][0] : null,
        payload,
      });

      setDraft('');
      setPrefill({});
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function toggle(t: TodoRow) {
    if (!deps) return;

    if (t.done_at) {
      patch(t.id, { done_at: null, record_id: null });
      try {
        await undoTodo(deps, t);
      } catch {
        patch(t.id, { done_at: t.done_at, record_id: t.record_id });
        toast.show('没撤销成功，再试一次');
      }
      reload();
      return;
    }

    patch(t.id, { done_at: new Date().toISOString() });
    try {
      const recordId = await completeTodo(deps, t);
      const target = recordTargetFor(t);
      const where = t.domain
        ? `已记进「${DOMAIN_META[target.domain]?.label ?? target.domain}」`
        : '已记进时间轴';
      toast.show(`完成，${where}`, {
        label: '撤销',
        run: () => void toggle({ ...t, done_at: 'now', record_id: recordId }),
      });
    } catch {
      patch(t.id, { done_at: null });
      toast.show('没记上，再试一次');
    }
    reload();
  }

  async function remove(t: TodoRow) {
    if (!db || !userId || !deps) return;
    patch(t.id, null);
    try {
      if (t.record_id) await undoTodo(deps, t);
      await deleteTodo(db, { userId, id: t.id });
    } catch {
      reload();
      toast.show('没删掉，再试一次');
      return;
    }
    reload();

    // 还没完成的待办删了能找回 —— 原样再加一条；已完成的连着记录，不做恢复
    if (!t.done_at) {
      toast.show('已删除', {
        label: '撤销',
        run: () =>
          void addTodo(db, {
            userId,
            title: t.title,
            note: t.note,
            dueAt: t.due_at,
            domain: t.domain,
            kind: t.kind,
            payload: t.payload,
          }).then(reload),
      });
    }
  }

  const prefillFields = domain ? numericFieldsFor(domain) : [];

  return (
    <div className="card pad">
      <div className="card-h" style={{ marginBottom: 12 }}>
        <h3>待办</h3>
        <div className="right" style={{ display: 'flex', gap: 8 }}>
          <span className="badge b-gray">
            未完成 {groups.openTotal - groups.staleAll.length}
          </span>
          {groups.done.length > 0 ? (
            <span className="badge b-green">已完成 {groups.done.length}</span>
          ) : null}
        </div>
      </div>

      <div className="todo-add">
        <input
          className="input"
          placeholder="要做点什么？回车添加"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void create();
            }
          }}
        />
        <button
          className="btn btn-sm btn-primary"
          onClick={() => void create()}
          disabled={busy || !draft.trim()}
        >
          添加
        </button>
      </div>

      {/* 模块与预填只在开始写的时候出现 —— 空着的时候卡片就是一个输入框 */}
      <div className="todo-meta-row" data-hidden={!draft.trim() && !domain ? '' : undefined}>
        <select
          className="input"
          value={domain}
          onChange={(e) => {
            const d = e.target.value as Domain | '';
            setDomain(d);
            setKind(d ? DOMAIN_KINDS[d][0] : '');
            setPrefill({});
          }}
        >
          <option value="">不归属模块</option>
          {MODULE_OPTIONS.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>

        {domain ? (
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {DOMAIN_KINDS[domain].map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        ) : null}

        {prefillFields.map((f) => (
          <label className="todo-prefill" key={f.path}>
            <input
              className="input"
              inputMode="decimal"
              placeholder={f.label}
              value={prefill[f.path] ?? ''}
              onChange={(e) => setPrefill((p) => ({ ...p, [f.path]: e.target.value }))}
            />
            {f.unit ? <span>{f.unit}</span> : null}
          </label>
        ))}
      </div>

      {list.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 12, lineHeight: 1.8 }}>
          还没有待办。写一件、选个模块 —— 右滑完成、左滑撤销，完成后会自动记进那个模块。
        </p>
      ) : (
        <div className="todo-list">
          {groups.ordered.map(([domainKey, rows]) => {
            const meta = domainKey ? DOMAIN_META[domainKey as Domain] : null;
            return (
              <div className="todo-group" key={domainKey || 'none'}>
                <div className="todo-group-h">
                  <i style={{ background: meta?.dot ?? 'var(--txt-3)' }} />
                  {meta?.label ?? '其他'}
                  <span>{groups.totalByDomain.get(domainKey) ?? rows.length}</span>
                </div>
                {rows.map((t) => (
                  <TodoRow
                    key={t.id}
                    todo={t}
                    idleDays={idleDaysOf(t, nowMs)}
                    onComplete={() => void toggle(t)}
                    onUndo={() => void toggle(t)}
                    onRemove={() => void remove(t)}
                  />
                ))}
              </div>
            );
          })}

          {groups.staleAll.length > 0 ? (
            <div className="todo-group">
              <div className="todo-group-h">
                <i style={{ background: 'var(--txt-3)' }} />
                搁置超过 {STALE_DAYS} 天
                <span>{groups.staleAll.length}</span>
              </div>
              {staleOpen
                ? groups.staleAll.map((t) => (
                    <TodoRow
                      key={t.id}
                      todo={t}
                      idleDays={idleDaysOf(t, nowMs)}
                      onComplete={() => void toggle(t)}
                      onUndo={() => void toggle(t)}
                      onRemove={() => void remove(t)}
                    />
                  ))
                : null}
              <button className="btn btn-sm todo-more" onClick={() => setStaleOpen((v) => !v)}>
                {staleOpen ? '收起' : `展开 ${groups.staleAll.length} 条`}
              </button>
            </div>
          ) : null}

          {!showAllOpen && groups.openTotal > OPEN_LIMIT ? (
            <button
              className="btn btn-sm todo-more"
              onClick={() => setShowAllOpen(true)}
            >
              还有{' '}
              {Math.max(0, groups.openTotal - groups.staleAll.length - OPEN_LIMIT)}{' '}
              条未完成，展开
            </button>
          ) : null}

          {groups.done.length > 0 ? (
            <div className="todo-group">
              <div className="todo-group-h">
                <i style={{ background: 'var(--green)' }} />
                已完成
                <span>{groups.done.length}</span>
              </div>
              {groups.done.map((t) => (
                <TodoRow
                  key={t.id}
                  todo={t}
                  onComplete={() => void toggle(t)}
                  onUndo={() => void toggle(t)}
                  onRemove={() => void remove(t)}
                />
              ))}
              {!showAllDone && groups.doneTotal > DONE_LIMIT ? (
                <button
                  className="btn btn-sm todo-more"
                  onClick={() => setShowAllDone(true)}
                >
                  还有 {groups.doneTotal - DONE_LIMIT} 条已完成
                </button>
              ) : null}
            </div>
          ) : null}

          {groups.doneArchive > 0 ? (
            <p className="todo-archive">
              更早完成的 {groups.doneArchive} 条不在首页显示（记录还在）
            </p>
          ) : null}
        </div>
      )}

      {list.length > 0 ? (
        <div className="todo-hint">
          <Icon name="chevronRight" size={11} strokeWidth={2} style={{ transform: 'rotate(180deg)' }} />
          右滑完成 · 左滑撤销 · 挂了模块的会写进对应模块
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function TodoRow({
  todo,
  idleDays,
  onComplete,
  onUndo,
  onRemove,
}: {
  todo: TodoRow;
  /** 加了多少天还没动 —— 超过阈值才显示 */
  idleDays?: number;
  onComplete: () => void;
  onUndo: () => void;
  onRemove: () => void;
}) {
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);
  const done = todo.done_at !== null;

  const offset = useMemo(() => Math.max(-140, Math.min(140, dx)), [dx]);

  const commit = (d: number) => {
    if (d >= COMMIT) onComplete();
    else if (d <= -COMMIT) onUndo();
    setDx(0);
  };

  const filled = Object.keys(todo.payload ?? {}).filter((k) => k !== 'title');

  return (
    <div className={`todo-row${done ? ' done' : ''}`}>
      <div className="todo-bg done" style={{ opacity: offset > 8 ? 1 : 0 }}>
        <Icon name="check" size={13} strokeWidth={2.2} />
        完成
      </div>
      <div className="todo-bg undo" style={{ opacity: offset < -8 ? 1 : 0 }}>
        撤销
        <Icon name="clock" size={13} strokeWidth={2} />
      </div>

      <div
        className="todo-body"
        style={{
          transform: `translateX(${offset}px)`,
          transition: offset === 0 ? 'transform 0.16s var(--ease)' : 'none',
        }}
        onPointerDown={(e) => {
          // 这里不能立刻 setPointerCapture —— 会抢走行内按钮的 click
          drag.current = { x: e.clientX, y: e.clientY, axis: null };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const mx = e.clientX - d.x;
          const my = e.clientY - d.y;
          if (!d.axis && (Math.abs(mx) > 6 || Math.abs(my) > 6)) {
            d.axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
            if (d.axis === 'x') {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* 合成事件会抛 */
              }
            }
          }
          if (d.axis === 'x') {
            e.preventDefault();
            setDx(mx);
          }
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d?.axis === 'x') commit(e.clientX - d.x);
          else setDx(0);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDx(0);
        }}
      >
        <button
          className={`todo-check${done ? ' on' : ''}`}
          aria-label={done ? '撤销完成' : '完成'}
          onClick={() => (done ? onUndo() : onComplete())}
        >
          {done ? <Icon name="check" size={12} strokeWidth={2.4} /> : null}
        </button>

        <span className="todo-title">{todo.title}</span>

        {filled.length > 0 ? (
          <span className="todo-prefill-tags">
            {filled.slice(0, 2).map((k) => (
              <i key={k}>{String((todo.payload as Record<string, unknown>)[k])}</i>
            ))}
          </span>
        ) : null}

        {!done && idleDays !== undefined && idleDays >= IDLE_DAYS ? (
          <span className="todo-idle">搁置 {idleDays} 天</span>
        ) : null}

        {todo.done_at ? <span className="todo-time">{clock(todo.done_at)}</span> : null}

        <button className="todo-del" aria-label="删除待办" onClick={onRemove}>
          <Icon name="trash" size={12} />
        </button>
      </div>
    </div>
  );
}

/** 加了多久还没动 */
function idleDaysOf(todo: TodoRow, nowMs: number | null): number | undefined {
  return nowMs === null ? undefined : daysSince(todo.created_at, nowMs);
}

function clock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
