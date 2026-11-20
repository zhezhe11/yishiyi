'use client';

import { useCallback, useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { addTodo, listOpenTodosForDomains, type TodoRow } from '@/lib/db/todos';
import { completeTodo, recordTargetFor, undoTodo } from '@/lib/local/todo-actions';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import { DOMAIN_META } from '@/lib/local/presentation';
import { kindLabel } from '@/lib/domain/kind-labels';

/**
 * 模块页里嵌的待办块。
 *
 * 只显示**归属在这个模块**的待办 —— 没归模块的不出现在任何模块页，
 * 那些只在首页的「其他」里。勾一下就完成，写进本模块的记录。
 */
export function ModuleTodos({
  domains,
  activeDomain,
  label,
}: {
  /** 这一页对应哪几个域（合并页会有多个） */
  domains: Domain[];
  /** 当前标签页对应的域 —— 新建待办时用它的类型，不跟着第一个域走 */
  activeDomain?: Domain;
  label: string;
}) {
  const { db, userId, add, refresh } = useStore();
  const toast = useToast();

  const [rev, setRev] = useState(0);
  const [draft, setDraft] = useState('');
  /** 当前标签对应的域：切标签时类型选项要跟着变 */
  const active = activeDomain ?? domains[0];
  const [kind, setKind] = useState(DOMAIN_KINDS[active][0]);
  const [kindFor, setKindFor] = useState(active);
  if (kindFor !== active) {
    setKindFor(active);
    setKind(DOMAIN_KINDS[active][0]);
  }
  const [busy, setBusy] = useState(false);

  const { data } = useAsyncData<TodoRow[]>(
    `module-todos:${userId ?? ''}:${domains.join(',')}:${rev}`,
    async () => {
      if (!db || !userId) return [];
      return listOpenTodosForDomains(db, { userId, domains });
    },
  );

  // 勾掉的先从列表里拿走，落库在后台 —— 不用等两次写库 + 一次重读才看到变化
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const list = (data ?? []).filter((t) => !hidden.has(t.id));
  const reload = useCallback(() => setRev((n) => n + 1), []);
  const setGone = (id: string, gone: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (gone) next.add(id);
      else next.delete(id);
      return next;
    });

  const deps = useMemo(() => (db && userId ? { db, userId, add, refresh } : null), [
    db,
    userId,
    add,
    refresh,
  ]);

  async function create() {
    if (!db || !userId || !draft.trim()) return;
    const domain = active;
    setBusy(true);
    try {
      await addTodo(db, { userId, title: draft, domain, kind });
      setDraft('');
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function complete(t: TodoRow) {
    if (!deps) return;
    setGone(t.id, true);
    try {
      const recordId = await completeTodo(deps, t);
      const target = recordTargetFor(t);
      toast.show(`完成，已记进「${DOMAIN_META[target.domain]?.label ?? target.domain}」`, {
        label: '撤销',
        run: () =>
          void undoTodo(deps, { ...t, done_at: 'now', record_id: recordId }).then(() => {
            setGone(t.id, false);
            reload();
          }),
      });
    } catch {
      setGone(t.id, false);
      toast.show('没记上，再试一次');
    }
    reload();
  }

  // 一个还没完成、但也没挂模块的？不显示 —— 首页才有
  return (
    <div className="card pad" style={{ marginTop: 16 }}>
      <div className="card-h" style={{ marginBottom: 10 }}>
        <h3>{label}的待办</h3>
        <div className="right">
          <span className="badge b-gray">{list.length}</span>
        </div>
      </div>

      {list.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--txt-3)', marginBottom: 10 }}>
          这个模块下还没有待办。加一件，完成时会直接记进{label}。
        </p>
      ) : (
        <div className="mt-list">
          {list.map((t) => {
            const meta = t.domain ? DOMAIN_META[t.domain as Domain] : null;
            const filled = Object.keys(t.payload ?? {}).filter((k) => k !== 'title');
            return (
              <div className="mt-row" key={t.id}>
                <button
                  className="todo-check"
                  aria-label="完成"
                  onClick={() => void complete(t)}
                />
                <span className="mt-title">{t.title}</span>
                {filled.length > 0 ? (
                  <span className="todo-prefill-tags">
                    {filled.slice(0, 2).map((k) => (
                      <i key={k}>{String((t.payload as Record<string, unknown>)[k])}</i>
                    ))}
                  </span>
                ) : null}
                <span className="mt-tag">{meta?.label ?? t.domain}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="todo-add" style={{ marginTop: 10 }}>
        <select
          className="input"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          style={{ flex: '0 0 108px' }}
        >
          {DOMAIN_KINDS[active].map((k) => (
            <option key={k} value={k}>
              {kindLabel(k)}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder={`加一件${label}的待办…`}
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
          <Icon name="plus" size={12} strokeWidth={2} />
          添加
        </button>
      </div>
    </div>
  );
}
