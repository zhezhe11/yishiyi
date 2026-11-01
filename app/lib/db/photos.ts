/**
 * 旅程照片 —— 挂在 geo 记录（一次到访）上。
 *
 * 图片本体存 data URL 文本，浏览器里直接喂给 <img src>。
 */

import type { DbClient } from './client';

export interface TripPhoto {
  id: string;
  record_id: string;
  name: string;
  mime: string;
  data: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  caption: string | null;
  created_at: string;
}

export interface AddPhotoInput {
  userId: string;
  recordId: string;
  name: string;
  mime: string;
  data: string;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  caption?: string | null;
}

export async function listPhotos(
  db: DbClient,
  args: { userId: string; recordId: string },
): Promise<TripPhoto[]> {
  return db.query<TripPhoto>(
    `select id, record_id, name, mime, data, width, height, bytes, caption, created_at
       from trip_photo
      where user_id = $1 and record_id = $2
      order by created_at, id`,
    [args.userId, args.recordId],
  );
}

/** 每条记录有几张照片 —— 一次查完，避免按记录逐条查 */
export async function countPhotos(
  db: DbClient,
  args: { userId: string },
): Promise<Map<string, number>> {
  const rows = await db.query<{ record_id: string; n: string }>(
    `select record_id, count(*)::text as n
       from trip_photo
      where user_id = $1
      group by record_id`,
    [args.userId],
  );
  const map = new Map<string, number>();
  for (const r of rows) map.set(r.record_id, Number(r.n));
  return map;
}

export async function addPhoto(
  db: DbClient,
  args: AddPhotoInput,
): Promise<{ id: string }> {
  const rows = await db.query<{ id: string }>(
    `insert into trip_photo
       (user_id, record_id, name, mime, data, width, height, bytes, caption)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     returning id`,
    [
      args.userId,
      args.recordId,
      args.name,
      args.mime,
      args.data,
      args.width ?? null,
      args.height ?? null,
      args.bytes ?? null,
      args.caption ?? null,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('照片写入失败');
  return { id };
}

export async function deletePhoto(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query('delete from trip_photo where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);
}