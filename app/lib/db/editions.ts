/**
 * 报面的读写。
 *
 * 同一天可能同时有技能版和快报版：读的时候技能版优先。
 */

import type { DbClient } from './client';
import type { Edition } from '@/lib/digest/edition';

export type EditionSource = 'skill' | 'quick';

export interface EditionRow {
  id: string;
  date: string;
  issue: string;
  source: EditionSource;
  payload: Edition;
  created_at: string;
  updated_at: string;
}

export interface EditionSummary {
  date: string;
  issue: string;
  source: EditionSource;
  kept: number;
}

export async function saveEdition(
  db: DbClient,
  args: { userId: string; edition: Edition; source: EditionSource },
): Promise<void> {
  await db.query(
    `insert into edition (user_id, date, issue, source, payload)
     values ($1, $2, $3, $4, $5::jsonb)
     on conflict (user_id, date, source) do update
       set issue = excluded.issue,
           payload = excluded.payload,
           updated_at = now()`,
    [args.userId, args.edition.date, args.edition.issue, args.source, JSON.stringify(args.edition)],
  );
}

/** 某一天的版面 —— 技能版优先，没有就退到快报 */
export async function getEdition(
  db: DbClient,
  args: { userId: string; date: string },
): Promise<{ edition: Edition; source: EditionSource } | null> {
  const rows = await db.query<{ payload: Edition; source: EditionSource }>(
    `select payload, source
       from edition
      where user_id = $1 and date = $2
      order by case source when 'skill' then 0 else 1 end
      limit 1`,
    [args.userId, args.date],
  );
  const row = rows[0];
  return row ? { edition: row.payload, source: row.source } : null;
}

/** 往期列表，新到旧 */
export async function listEditions(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<EditionSummary[]> {
  const rows = await db.query<{
    date: string;
    issue: string;
    source: EditionSource;
    kept: string | number;
  }>(
    `select date::text as date,
            issue,
            source,
            coalesce((payload -> 'stats' ->> 'kept')::numeric, 0) as kept
       from edition
      where user_id = $1
      order by date desc
      limit $2`,
    [args.userId, Math.min(args.limit ?? 60, 200)],
  );
  return rows.map((r) => ({ ...r, kept: Number(r.kept) || 0 }));
}

export async function deleteEdition(
  db: DbClient,
  args: { userId: string; date: string },
): Promise<void> {
  await db.query('delete from edition where user_id = $1 and date = $2', [
    args.userId,
    args.date,
  ]);
}
