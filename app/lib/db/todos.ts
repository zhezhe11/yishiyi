/**
 * 待办读写。
 *
 * 待办完成时会写一条 `goal / habit_checkin` 记录（由调用方经由 store.add 完成），
 * 这里只负责把那条记录的 id 记下来 / 清掉。
 */

import type { DbClient } from './client';

export interface TodoRow {
  id: string;
  user_id: string;
  title: string;
  note: string | null;
  due_at: string | null;
  done_at: string | null;
  record_id: string | null;
  position: number;
  created_at: string;
  updated_at: string;
}

export async function listTodos(
  db: DbClient,
  args: { userId: string },
): Promise<TodoRow[]> {
  return db.query<TodoRow>(
    `select id, user_id, title, note, due_at, done_at, record_id, position,
            created_at, updated_at
       from todo
      where user_id = $1
      order by (done_at is not null), position, created_at desc`,
    [args.userId],
  );
}

export async function addTodo(
  db: DbClient,
  args: { userId: string; title: string; note?: string | null; dueAt?: string | null },
): Promise<{ id: string }> {
  const title = args.title.trim();
  if (!title) throw new Error('待办内容不能为空');

  const rows = await db.query<{ id: string }>(
    `insert into todo (user_id, title, note, due_at, position)
     values ($1, $2, $3, $4,
             coalesce((select max(position) + 1 from todo where user_id = $1), 0))
     returning id`,
    [args.userId, title, args.note ?? null, args.dueAt ?? null],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('待办写入失败');
  return { id };
}

export async function deleteTodo(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query('delete from todo where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);
}

/** 标完成 —— 同时记下那条记录 */
export async function markDone(
  db: DbClient,
  args: { userId: string; id: string; recordId: string | null },
): Promise<void> {
  await db.query(
    `update todo
        set done_at = now(), record_id = $3, updated_at = now()
      where user_id = $1 and id = $2`,
    [args.userId, args.id, args.recordId],
  );
}

/** 撤销完成 —— 清掉 done_at 与记录关联（记录的软删由调用方做） */
export async function markUndone(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query(
    `update todo
        set done_at = null, record_id = null, updated_at = now()
      where user_id = $1 and id = $2`,
    [args.userId, args.id],
  );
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
