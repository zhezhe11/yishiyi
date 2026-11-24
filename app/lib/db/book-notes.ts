/**
 * 书本笔记与思维导图 —— 按 `book_key`（书名 + 作者）挂。
 *
 * 为什么不挂 record：同一本书会有想读/在读/读完多条记录，
 * 笔记和导图是「这本书」的东西，不是「某一次记录」的东西。
 */

import type { DbClient } from './client';
import { recordChange } from './changes';
import type { TreeNode } from '@/lib/mindmap/layout';
import { isRemote, remote } from '@/lib/data/remote';

/** 导图与笔记挂在哪种对象上：书 或 技能 */
export type SubjectKind = 'book' | 'skill';

export interface BookNote {
  id: string;
  /** 对象键：书是「书名::作者」，技能是技能名 */
  book_key: string;
  kind: SubjectKind;
  body: string;
  page: number | null;
  /** 挂在哪个节点的哪个位置：哪张导图 + 节点名。空 = 不挂 */
  map_id: string | null;
  node_name: string | null;
  created_at: string;
  updated_at: string;
}

export async function listNotes(
  db: DbClient,
  args: { userId: string; bookKey: string; kind?: SubjectKind },
): Promise<BookNote[]> {
  if (isRemote(db)) return remote('book-notes.listNotes', args);
  return db.query<BookNote>(
    `select id, book_key, kind, body, page, map_id, node_name, created_at, updated_at
       from book_note
      where user_id = $1 and book_key = $2 and kind = $3
      order by created_at desc`,
    [args.userId, args.bookKey, args.kind ?? 'book'],
  );
}

export async function addNote(
  db: DbClient,
  args: {
    userId: string;
    bookKey: string;
    kind?: SubjectKind;
    body: string;
    page?: number | null;
    /** 挂到哪张导图的哪个节点 */
    mapId?: string | null;
    nodeName?: string | null;
  },
): Promise<{ id: string }> {
  if (isRemote(db)) return remote('book-notes.addNote', args);
  const body = args.body.trim();
  if (!body) throw new Error('笔记不能为空');

  const rows = await db.query<{ id: string }>(
    `insert into book_note (user_id, book_key, kind, body, page, map_id, node_name)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id`,
    [
      args.userId,
      args.bookKey,
      args.kind ?? 'book',
      body,
      args.page ?? null,
      args.mapId ?? null,
      args.nodeName ?? null,
    ],
  );

  const id = rows[0]?.id;
  if (!id) throw new Error('笔记写入失败');

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_note',
    rowId: id,
    op: 'upsert',
    fields: {
      book_key: args.bookKey,
      kind: args.kind ?? 'book',
      body,
      page: args.page ?? null,
      map_id: args.mapId ?? null,
      node_name: args.nodeName ?? null,
    },
  });
  return { id };
}

export async function deleteNote(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  if (isRemote(db)) return remote('book-notes.deleteNote', args);
  await db.query('delete from book_note where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_note',
    rowId: args.id,
    op: 'delete',
  });
}

export interface BookMapRow {
  id: string;
  book_key: string;
  title: string;
  root: TreeNode;
  created_at: string;
  updated_at: string;
}

/** 一本书的所有导图，按创建顺序 —— 界面上下拉切换 */
export async function listBookMaps(
  db: DbClient,
  args: { userId: string; bookKey: string; kind?: SubjectKind },
): Promise<BookMapRow[]> {
  if (isRemote(db)) return remote('book-notes.listBookMaps', args);
  return db.query<BookMapRow>(
    `select id, book_key, title, root, created_at, updated_at
       from book_map
      where user_id = $1 and book_key = $2 and kind = $3
      order by created_at`,
    [args.userId, args.bookKey, args.kind ?? 'book'],
  );
}

export async function createBookMap(
  db: DbClient,
  args: {
    userId: string;
    bookKey: string;
    kind?: SubjectKind;
    title: string;
    root: TreeNode;
  },
): Promise<{ id: string }> {
  if (isRemote(db)) return remote('book-notes.createBookMap', args);
  const rows = await db.query<{ id: string }>(
    `insert into book_map (user_id, book_key, kind, title, root)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [
      args.userId,
      args.bookKey,
      args.kind ?? 'book',
      args.title.trim() || '导图',
      JSON.stringify(args.root),
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('导图创建失败');

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_map',
    rowId: id,
    op: 'upsert',
    fields: {
      book_key: args.bookKey,
      kind: args.kind ?? 'book',
      title: args.title.trim() || '导图',
      root: args.root,
    },
  });
  return { id };
}

export async function saveBookMap(
  db: DbClient,
  args: { userId: string; mapId: string; root: TreeNode },
): Promise<void> {
  if (isRemote(db)) return remote('book-notes.saveBookMap', args);
  await db.query(
    `update book_map set root = $3, updated_at = now()
      where user_id = $1 and id = $2`,
    [args.userId, args.mapId, JSON.stringify(args.root)],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_map',
    rowId: args.mapId,
    op: 'upsert',
    fields: { root: args.root },
  });
}

export async function renameBookMap(
  db: DbClient,
  args: { userId: string; mapId: string; title: string },
): Promise<void> {
  if (isRemote(db)) return remote('book-notes.renameBookMap', args);
  await db.query(
    'update book_map set title = $3, updated_at = now() where user_id = $1 and id = $2',
    [args.userId, args.mapId, args.title.trim() || '导图'],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_map',
    rowId: args.mapId,
    op: 'upsert',
    fields: { title: args.title.trim() || '导图' },
  });
}

/** 删导图时，笔记不跟着删，只把节点关联断开（map_id 置空由外键 set null 完成） */
export async function deleteBookMap(
  db: DbClient,
  args: { userId: string; mapId: string },
): Promise<void> {
  if (isRemote(db)) return remote('book-notes.deleteBookMap', args);
  await db.query('delete from book_map where user_id = $1 and id = $2', [
    args.userId,
    args.mapId,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'book_map',
    rowId: args.mapId,
    op: 'delete',
  });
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
  if (isRemote(db)) return remote('book-notes.bookExtras', args);
  const [counts, maps] = await Promise.all([
    db.query<{ book_key: string; n: string }>(
      `select book_key, count(*)::text as n
         from book_note
        where user_id = $1 and kind = 'book'
        group by book_key`,
      [args.userId],
    ),
    db.query<{ book_key: string }>(
      "select book_key from book_map where user_id = $1 and kind = 'book'",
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