'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import {
  addTodo,
  deleteTodo,
  listTodos,
  markDone,
  markUndone,
  type TodoRow,
} from '@/lib/db/todos';
import { softDeleteRecord } from '@/lib/db/records';

/**
 * 待办 —— 首页顶部。
 *
 * 右滑完成、左滑撤销。完成时不只改状态：会写一条 `goal / habit_checkin` 记录，
 * 于是它出现在时间轴、指标和相关性分析里 —— 待办和人生数据是同一条线。
 * 撤销完成就把那条记录软删掉，不留痕迹。
 */

const COMMIT = 72;

export function TodoCard() {
  const { db, userId, add, refresh } = useStore();
  const toast = useToast();

  const [rev, setRev] = useState(0);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const { data: todos } = useAsyncData<TodoRow[]>(
    `todos:${userId ?? ''}:${rev}`,
    async () => {
      if (!db || !userId) return [];
      return listTodos(db, { userId });
    },
  );

  const list = todos ?? [];
  const open = list.filter((t) => !t.done_at);
  const done = list.filter((t) => t.done_at);

  const reload = useCallback(() => setRev((n) => n + 1), []);

  async function create() {
    if (!db || !userId || !draft.trim()) return;
    setBusy(true);
    try {
      await addTodo(db, { userId, title: draft });
      setDraft('');
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function complete(t: TodoRow) {
    if (!db || !userId) return;
    // 先写记录，拿到 id 再和待办连起来 —— 反过来的话中途失败会留下孤立的待办状态
    const recordId = await add({
      domain: 'goal',
      kind: 'habit_checkin',
      occurredAt: new Date(),
      title: t.title,
      payload: { title: t.title, goalType: 'habit', cadence: 'once' },
      note: t.note,
    });
    await markDone(db, { userId, id: t.id, recordId });
    reload();
    toast.show('完成，已记进时间轴');
  }

  async function undo(t: TodoRow) {
    if (!db || !userId) return;
    if (t.record_id) {
      await softDeleteRecord(db, { userId, id: t.record_id });
      await refresh();
    }
    await markUndone(db, { userId, id: t.id });
    reload();
  }

  async function remove(t: TodoRow) {
    if (!db || !userId) return;
    if (t.record_id) {
      await softDeleteRecord(db, { userId, id: t.record_id });
      await refresh();
    }
    await deleteTodo(db, { userId, id: t.id });
    reload();
  }

  return (
    <div className="card pad">
      <div className="card-h" style={{ marginBottom: 12 }}>
        <h3>待办</h3>
        <span className="sub">TODO</span>
        <div className="right" style={{ display: 'flex', gap: 8 }}>
          <span className="badge b-gray">未完成 {open.length}</span>
          {done.length > 0 ? <span className="badge b-green">已完成 {done.length}</span> : null}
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

      {list.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 12, lineHeight: 1.8 }}>
          还没有待办。写一件，右滑完成、左滑撤销 —— 完成后会自动记进时间轴。
        </p>
      ) : (
        <div className="todo-list">
          {list.map((t) => (
            <TodoRow
              key={t.id}
              todo={t}
              onComplete={() => void complete(t)}
              onUndo={() => void undo(t)}
              onRemove={() => void remove(t)}
            />
          ))}
        </div>
      )}

      {list.length > 0 ? (
        <div className="todo-hint">
          <Icon name="chevronRight" size={11} strokeWidth={2} style={{ transform: 'rotate(180deg)' }} />
          右滑完成 · 左滑撤销
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function TodoRow({
  todo,
  onComplete,
  onUndo,
  onRemove,
}: {
  todo: TodoRow;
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
          // 这里**不能**立刻 setPointerCapture —— 一旦捕获，浏览器会把后续 click
          // 改派给捕获元素，行里的「完成」「删除」按钮就再也收不到了。
          // 等确认是横向拖动再捕获。
          drag.current = { x: e.clientX, y: e.clientY, axis: null };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const mx = e.clientX - d.x;
          const my = e.clientY - d.y;
          // 先判方向：竖着滑就交还给页面滚动
          if (!d.axis && (Math.abs(mx) > 6 || Math.abs(my) > 6)) {
            d.axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
            if (d.axis === 'x') {
              // 确认是横向拖动才捕获指针 —— 这样单纯的点击不会被抢走
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* 合成事件或已抬起的指针会抛，没捕获也能靠 move/up 走完 */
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

        {todo.done_at ? <span className="todo-time">{clock(todo.done_at)}</span> : null}

        <button className="todo-del" aria-label="删除待办" onClick={onRemove}>
          <Icon name="trash" size={12} />
        </button>
      </div>
    </div>
  );
}

function clock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
