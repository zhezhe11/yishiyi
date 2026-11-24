/**
 * 待办读写。
 *
 * 待办完成时会写一条 `goal / habit_checkin` 记录（由调用方经由 store.add 完成），
 * 这里只负责把那条记录的 id 记下来 / 清掉。
 */

import type { DbClient } from './client';
import { recordChange } from './changes';
import { isRemote, remote } from '@/lib/data/remote';

export interface TodoRow {
  id: string;
  user_id: string;
  title: string;
  note: string | null;
  due_at: string | null;
  done_at: string | null;
  record_id: string | null;
  /** 归属模块（12 域之一）；空 = 不归属，首页「其他」 */
  domain: string | null;
  /** 完成后写成哪种记录 */
  kind: string | null;
  /** 预填字段，完成时带进记录 */
  payload: Record<string, unknown>;
  position: number;
  created_at: string;
  updated_at: string;
}

export async function listTodos(
  db: DbClient,
  args: { userId: string },
): Promise<TodoRow[]> {
  if (isRemote(db)) return remote('todos.listTodos', args);
  return db.query<TodoRow>(
    `select id, user_id, title, note, due_at, done_at, record_id, domain, kind, payload,
            position, created_at, updated_at
       from todo
      where user_id = $1
      order by (done_at is not null), position, created_at desc`,
    [args.userId],
  );
}

export async function addTodo(
  db: DbClient,
  args: {
    userId: string;
    title: string;
    note?: string | null;
    dueAt?: string | null;
    domain?: string | null;
    kind?: string | null;
    payload?: Record<string, unknown>;
  },
): Promise<{ id: string }> {
  if (isRemote(db)) return remote('todos.addTodo', args);
  const title = args.title.trim();
  if (!title) throw new Error('待办内容不能为空');

  const rows = await db.query<{ id: string }>(
    `insert into todo (user_id, title, note, due_at, domain, kind, payload, position)
     values ($1, $2, $3, $4, $5, $6, $7,
             coalesce((select max(position) + 1 from todo where user_id = $1), 0))
     returning id`,
    [
      args.userId,
      title,
      args.note ?? null,
      args.dueAt ?? null,
      args.domain ?? null,
      args.kind ?? null,
      JSON.stringify(args.payload ?? {}),
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('待办写入失败');

  await recordChange(db, {
    userId: args.userId,
    tbl: 'todo',
    rowId: id,
    op: 'upsert',
    fields: {
      title,
      note: args.note ?? null,
      due_at: args.dueAt ?? null,
      domain: args.domain ?? null,
      kind: args.kind ?? null,
      payload: args.payload ?? {},
    },
  });
  return { id };
}

export async function deleteTodo(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  if (isRemote(db)) return remote('todos.deleteTodo', args);
  await db.query('delete from todo where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'todo',
    rowId: args.id,
    op: 'delete',
  });
}

/** 标完成 —— 同时记下那条记录 */
export async function markDone(
  db: DbClient,
  args: { userId: string; id: string; recordId: string | null },
): Promise<void> {
  if (isRemote(db)) return remote('todos.markDone', args);
  await db.query(
    `update todo
        set done_at = now(), record_id = $3, updated_at = now()
      where user_id = $1 and id = $2`,
    [args.userId, args.id, args.recordId],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'todo',
    rowId: args.id,
    op: 'upsert',
    // 对端按这个时间落库，几毫秒的偏差不影响次序（HLC 才是仲裁）
    fields: { done_at: new Date().toISOString(), record_id: args.recordId },
  });
}

/** 撤销完成 —— 清掉 done_at 与记录关联（记录的软删由调用方做） */
export async function markUndone(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  if (isRemote(db)) return remote('todos.markUndone', args);
  await db.query(
    `update todo
        set done_at = null, record_id = null, updated_at = now()
      where user_id = $1 and id = $2`,
    [args.userId, args.id],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'todo',
    rowId: args.id,
    op: 'upsert',
    fields: { done_at: null, record_id: null },
  });
}

export interface TodoStats {
  open: number;
  doneToday: number;
  total: number;
}

/** 卡片头部的三个数 */
export async function todoStats(
  db: DbClient,
  args: { userId: string },
): Promise<TodoStats> {
  if (isRemote(db)) return remote('todos.todoStats', args);
  const rows = await db.query<{ open: string; done_today: string; total: string }>(
    `select count(*) filter (where done_at is null)::text         as open,
            count(*) filter (where done_at >= current_date)::text as done_today,
            count(*)::text                                        as total
       from todo
      where user_id = $1`,
    [args.userId],
  );
  const r = rows[0];
  return {
    open: Number(r?.open ?? 0),
    doneToday: Number(r?.done_today ?? 0),
    total: Number(r?.total ?? 0),
  };
}

/** 某几个模块下还没做完的待办 —— 模块页里嵌的那一块 */
export async function listOpenTodosForDomains(
  db: DbClient,
  args: { userId: string; domains: string[] },
): Promise<TodoRow[]> {
  if (isRemote(db)) return remote('todos.listOpenTodosForDomains', args);
  if (args.domains.length === 0) return [];
  return db.query<TodoRow>(
    `select id, user_id, title, note, due_at, done_at, record_id, domain, kind, payload,
            position, created_at, updated_at
       from todo
      where user_id = $1 and done_at is null and domain = any($2::text[])
      order by position, created_at desc`,
    [args.userId, args.domains],
  );
}
