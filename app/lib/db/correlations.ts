/**
 * 相关性存档。
 *
 * 对比台算出来的关系以前只是「算一次、看一眼」，关掉就没了。
 * 存下来之后，「状态 ↔ 健身」不再是一句概念，而是一行带 r、滞后、样本量的记录。
 */

import type { DbClient } from './client';
import { isRemote, remote } from '@/lib/data/remote';

export interface CorrelationRow {
  metric_a: string;
  metric_b: string;
  lag_days: number;
  r: number;
  n: number;
  computed_at: string;
}

export interface CorrelationInput {
  a: string;
  b: string;
  lagDays: number;
  r: number;
  n: number;
}

/** 样本太少的关系不值得存 —— 存了也只是噪声 */
export const MIN_SAMPLES_TO_KEEP = 7;

export async function saveCorrelations(
  db: DbClient,
  args: { userId: string; pairs: CorrelationInput[] },
): Promise<number> {
  if (isRemote(db)) return remote('correlations.saveCorrelations', args);
  let saved = 0;
  for (const p of args.pairs) {
    if (p.n < MIN_SAMPLES_TO_KEEP) continue;
    // 同一对指标正反各存一次没意义 —— 按字典序归一
    const [a, b] = p.a <= p.b ? [p.a, p.b] : [p.b, p.a];

    await db.query(
      `insert into correlation (user_id, metric_a, metric_b, lag_days, r, n, computed_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (user_id, metric_a, metric_b, lag_days)
       do update set r = excluded.r, n = excluded.n, computed_at = now()`,
      [args.userId, a, b, p.lagDays, p.r, p.n],
    );
    saved += 1;
  }
  return saved;
}

/** 取存档里最值得看的几条 —— 按相关强度排 */
export async function listCorrelations(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<CorrelationRow[]> {
  if (isRemote(db)) return remote('correlations.listCorrelations', args);
  return db.query<CorrelationRow>(
    `select metric_a, metric_b, lag_days, r, n, computed_at
       from correlation
      where user_id = $1
      order by abs(r) desc, computed_at desc
      limit $2`,
    [args.userId, args.limit ?? 12],
  );
}

export async function clearCorrelations(
  db: DbClient,
  args: { userId: string },
): Promise<void> {
  if (isRemote(db)) return remote('correlations.clearCorrelations', args);
  await db.query('delete from correlation where user_id = $1', [args.userId]);
}
