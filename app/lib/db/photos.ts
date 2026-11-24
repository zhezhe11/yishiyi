/**
 * 旅程照片 —— 挂在 geo 记录（一次到访）上。
 *
 * 图片本体存 data URL 文本，浏览器里直接喂给 <img src>。
 */

import type { DbClient } from './client';
import { isRemote, remote } from '@/lib/data/remote';

export interface TripPhoto {
  id: string;
  record_id: string;
  name: string;
  mime: string;
  data: string;
  thumb: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  caption: string | null;
  created_at: string;
}

/** 相册外面（城市封面、行程行）只读缩略图 */
export interface PhotoThumb {
  id: string;
  record_id: string;
  name: string;
  data: string;
}

export interface AddPhotoInput {
  userId: string;
  recordId: string;
  name: string;
  mime: string;
  data: string;
  thumb?: string | null;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  caption?: string | null;
}

export async function listPhotos(
  db: DbClient,
  args: { userId: string; recordId: string },
): Promise<TripPhoto[]> {
  if (isRemote(db)) return remote('photos.listPhotos', args);
  return db.query<TripPhoto>(
    `select id, record_id, name, mime, data, thumb, width, height, bytes, caption, created_at
       from trip_photo
      where user_id = $1 and record_id = $2
      order by created_at, id`,
    [args.userId, args.recordId],
  );
}

/**
 * 每条记录取前几张缩略图 —— 城市封面和行程行用。
 *
 * 用窗口函数在库里挑好再返回，不是把全部照片捞到前端再 slice。
 */
export async function coverPhotos(
  db: DbClient,
  args: { userId: string; perRecord?: number },
): Promise<Map<string, PhotoThumb[]>> {
  if (isRemote(db)) return remote('photos.coverPhotos', args);
  const per = Math.max(1, Math.min(args.perRecord ?? 3, 9));

  const rows = await db.query<PhotoThumb & { rn: number }>(
    `select record_id, id, name, coalesce(thumb, data) as data, rn
       from (
         select record_id, id, name, data, thumb,
                row_number() over (partition by record_id order by created_at, id) as rn
           from trip_photo
          where user_id = $1
       ) t
      where rn <= $2
      order by record_id, rn`,
    [args.userId, per],
  );

  const map = new Map<string, PhotoThumb[]>();
  for (const r of rows) {
    const list = map.get(r.record_id) ?? [];
    list.push({ id: r.id, record_id: r.record_id, name: r.name, data: r.data });
    map.set(r.record_id, list);
  }
  return map;
}

/** 每条记录有几张照片 —— 一次查完，避免按记录逐条查 */
export async function countPhotos(
  db: DbClient,
  args: { userId: string },
): Promise<Map<string, number>> {
  if (isRemote(db)) return remote('photos.countPhotos', args);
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
  if (isRemote(db)) return remote('photos.addPhoto', args);
  const rows = await db.query<{ id: string }>(
    `insert into trip_photo
       (user_id, record_id, name, mime, data, thumb, width, height, bytes, caption)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     returning id`,
    [
      args.userId,
      args.recordId,
      args.name,
      args.mime,
      args.data,
      args.thumb ?? null,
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
  if (isRemote(db)) return remote('photos.deletePhoto', args);
  await db.query('delete from trip_photo where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);
}