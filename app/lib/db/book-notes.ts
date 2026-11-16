/**
 * 书本笔记与思维导图 —— 按 `book_key`（书名 + 作者）挂。
 *
 * 为什么不挂 record：同一本书会有想读/在读/读完多条记录，
 * 笔记和导图是「这本书」的东西，不是「某一次记录」的东西。
 */

import type { DbClient } from './client';
import type { TreeNode } from '@/lib/mindmap/layout';

export interface BookNote {
  id: string;
  book_key: string;
  body: string;
  page: number | null;
  /** 挂在导图的哪个节点上（按名字）。空 = 不挂 */
  node_name: string | null;
  created_at: string;
  updated_at: string;
}

export async function listNotes(
  db: DbClient,
  args: { userId: string; bookKey: string },
): Promise<BookNote[]> {
  return db.query<BookNote>(
    `select id, book_key, body, page, node_name, created_at, updated_at
       from book_note
      where user_id = $1 and book_key = $2
      order by created_at desc`,
    [args.userId, args.bookKey],
  );
}

export async function addNote(
  db: DbClient,
  args: {
    userId: string;
    bookKey: string;
    body: string;
    page?: number | null;
    /** 挂到导图的某个节点 */
    nodeName?: string | null;
  },
): Promise<{ id: string }> {
  const body = args.body.trim();
  if (!body) throw new Error('笔记不能为空');

  const rows = await db.query<{ id: string }>(
    `insert into book_note (user_id, book_key, body, page, node_name)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [args.userId, args.bookKey, body, args.page ?? null, args.nodeName ?? null],
  );

  const id = rows[0]?.id;
  if (!id) throw new Error('笔记写入失败');
  return { id };
}

export async function deleteNote(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query('delete from book_note where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);
}

export async function getBookMap(
  db: DbClient,
  args: { userId: string; bookKey: string },
): Promise<TreeNode | null> {
  const rows = await db.query<{ root: TreeNode }>(
    'select root from book_map where user_id = $1 and book_key = $2',
    [args.userId, args.bookKey],
  );
  return rows[0]?.root ?? null;
}

export async function saveBookMap(
  db: DbClient,
  args: { userId: string; bookKey: string; root: TreeNode },
): Promise<void> {
  await db.query(
    `insert into book_map (user_id, book_key, root)
     values ($1, $2, $3)
     on conflict (user_id, book_key)
       do update set root = excluded.root, updated_at = now()`,
    [args.userId, args.bookKey, JSON.stringify(args.root)],
  );
}

export async function clearBookMap(
  db: DbClient,
  args: { userId: string; bookKey: string },
): Promise<void> {
  await db.query('delete from book_map where user_id = $1 and book_key = $2', [
    args.userId,
    args.bookKey,
  ]);
}

export interface BookExtra {
  notes: number;
  hasMap: boolean;
}

/** 一次查完所有书的笔记数与导图有无，用于书架角标 */
export async function bookExtras(
  db: DbClient,
  args: { userId: string },
): Promise<Map<string, BookExtra>> {
  const [counts, maps] = await Promise.all([
    db.query<{ book_key: string; n: string }>(
      `select book_key, count(*)::text as n
         from book_note
        where user_id = $1
        group by book_key`,
      [args.userId],
    ),
    db.query<{ book_key: string }>(
      'select book_key from book_map where user_id = $1',
      [args.userId],
    ),
  ]);

  const map = new Map<string, BookExtra>();
  for (const r of counts) {
    map.set(r.book_key, { notes: Number(r.n), hasMap: false });
  }
  for (const r of maps) {
    const cur = map.get(r.book_key) ?? { notes: 0, hasMap: false };
    cur.hasMap = true;
    map.set(r.book_key, cur);
  }
  return map;
}