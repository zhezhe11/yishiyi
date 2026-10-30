/**
 * 待确认队列读写（§5.5 第 5 级：永不静默丢弃）。
 */

import type { DbClient } from './client';

export type QueueReason =
  | 'no_text_capability'   // 当前接入点不允许外发文本
  | 'parse_failed'         // 模型没能给出结构化结果
  | 'unknown_domain'       // 识别不出属于哪个域
  | 'no_records'           // 解析成功但没有记录
  | 'rejected_records';    // 记录全被 schema 校验拒了

export interface QueueRow {
  id: string;
  text: string;
  reason: string;
  detail: string | null;
  degrade_level: string | null;
  provider_name: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_record_id: string | null;
}

export async function enqueueCapture(
  db: DbClient,
  input: {
    userId: string;
    text: string;
    reason: QueueReason;
    detail?: string | null;
    degradeLevel?: string | null;
    providerName?: string | null;
  },
): Promise<{ id: string }> {
  const rows = await db.query<{ id: string }>(
    `insert into capture_queue
       (user_id, text, reason, detail, degrade_level, provider_name)
     values ($1, $2, $3, $4, $5, $6)
     returning id`,
    [
      input.userId,
      input.text,
      input.reason,
      input.detail ?? null,
      input.degradeLevel ?? null,
      input.providerName ?? null,
    ],
  );
  return { id: rows[0].id };
}

export async function listQueue(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<QueueRow[]> {
  return db.query<QueueRow>(
    `select id, text, reason, detail, degrade_level, provider_name,
            created_at, resolved_at, resolved_record_id
       from capture_queue
      where user_id = $1 and resolved_at is null
      order by created_at desc
      limit $2`,
    [args.userId, Math.min(args.limit ?? 50, 200)],
  );
}

export async function resolveQueueItem(
  db: DbClient,
  args: { userId: string; id: string; recordId?: string | null },
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update capture_queue
        set resolved_at = now(), resolved_record_id = $3
      where id = $2 and user_id = $1 and resolved_at is null
      returning id`,
    [args.userId, args.id, args.recordId ?? null],
  );
  return rows.length > 0;
}