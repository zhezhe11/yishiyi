/**
 * 同步变更日志读写（§28.2、§28.5）。
 *
 * 服务端只做两件事：分配 seq（保证全序）与持久化。
 * 不裁决冲突 —— 字段级 LWW 由客户端在合并时确定性执行。
 */

import type { DbClient } from './client';
import type { HLC } from '@/lib/sync/hlc';
import { isRemote, remote } from '@/lib/data/remote';

export type SyncTable =
  | 'record'
  | 'entity'
  | 'entity_alias'
  | 'entity_link'
  | 'metric_value'
  | 'stage'
  | 'milestone'
  | 'goal'
  | 'habit'
  | 'habit_log'
  | 'state_log'
  | 'workout'
  | 'provider_config'
  | 'redact_term'
  | 'capture_queue'
  | 'ai_session'
  | 'book_note'
  | 'book_map'
  | 'interest'
  | 'feed'
  | 'feed_item'
  | 'todo'
  | 'record_entity'
  | 'correlation'
  | 'learning_map'
  | 'trip_photo'
  | 'journal'
  | 'journal_entity';

export interface ChangeRow {
  seq: string;
  tbl: string;
  row_id: string;
  op: 'upsert' | 'delete';
  fields: Record<string, unknown>;
  hlc: HLC;
  device_id: string;
  created_at: string;
}

/** 追加一条变更（每次写入都要产生一条，§28.2） */
export async function appendChange(
  db: DbClient,
  args: {
    userId: string;
    tbl: SyncTable;
    rowId: string;
    op: 'upsert' | 'delete';
    /** 仅本次变更的字段（字段级 delta） */
    fields: Record<string, unknown>;
    hlc: HLC;
    deviceId: string;
  },
): Promise<{ seq: string }> {
  if (isRemote(db)) return remote('sync.appendChange', args);
  const rows = await db.query<{ seq: string }>(
    `insert into sync_change (user_id, tbl, row_id, op, fields, hlc, device_id)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning seq`,
    [
      args.userId,
      args.tbl,
      args.rowId,
      args.op,
      JSON.stringify(args.fields),
      JSON.stringify(args.hlc),
      args.deviceId,
    ],
  );
  return { seq: String(rows[0]?.seq ?? '') };
}

/**
 * 拉取变更（增量）。
 * 用 seq > since 过滤；即使服务端 bigserial 因事务回滚出现空洞也不会漏。
 */
export async function pullChanges(
  db: DbClient,
  args: { userId: string; since?: number; limit?: number },
): Promise<{ changes: ChangeRow[]; serverSeq: number; hasMore: boolean }> {
  if (isRemote(db)) return remote('sync.pullChanges', args);
  const limit = Math.min(args.limit ?? 500, 1000);
  const since = args.since ?? 0;

  const rows = await db.query<{
    seq: string;
    tbl: string;
    row_id: string;
    op: 'upsert' | 'delete';
    fields: Record<string, unknown>;
    hlc: HLC;
    device_id: string;
    created_at: string;
  }>(
    `select seq, tbl, row_id, op, fields, hlc, device_id, created_at
       from sync_change
      where user_id = $1 and seq > $2
      order by seq
      limit $3`,
    [args.userId, since, limit + 1],
  );

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    changes: page.map((r) => ({
      seq: String(r.seq),
      tbl: r.tbl,
      row_id: r.row_id,
      op: r.op,
      fields: r.fields ?? {},
      hlc: r.hlc,
      device_id: r.device_id,
      created_at: r.created_at,
    })),
    serverSeq: page.length > 0 ? Number(page[page.length - 1].seq) : since,
    hasMore,
  };
}

/** 当前最大的 seq —— 客户端首次同步的起点 */
export async function currentSeq(
  db: DbClient,
  args: { userId: string },
): Promise<number> {
  if (isRemote(db)) return remote('sync.currentSeq', args);
  const rows = await db.query<{ seq: string | null }>(
    'select max(seq)::text as seq from sync_change where user_id = $1',
    [args.userId],
  );
  return Number(rows[0]?.seq ?? 0);
}

/** 记录一处冲突（被自动覆盖的两边都保留，供人复盘，§28.7） */
export async function recordConflict(
  db: DbClient,
  args: {
    userId: string;
    tableName: string;
    rowId: string;
    field?: string;
    local: unknown;
    remote: unknown;
    withinSeconds?: number;
  },
): Promise<void> {
  if (isRemote(db)) return remote('sync.recordConflict', args);
  await db.query(
    `insert into conflict
       (user_id, table_name, row_id, field, local, remote, within_seconds)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      args.userId,
      args.tableName,
      args.rowId,
      args.field ?? null,
      JSON.stringify(args.local ?? null),
      JSON.stringify(args.remote ?? null),
      args.withinSeconds ?? 5,
    ],
  );
}
