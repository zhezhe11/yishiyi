/**
 * 学习导图的读写。一个人一张。
 */

import type { DbClient } from './client';
import type { TreeNode } from '@/lib/mindmap/layout';

export async function getLearningMap(
  db: DbClient,
  args: { userId: string },
): Promise<TreeNode | null> {
  const rows = await db.query<{ root: TreeNode }>(
    'select root from learning_map where user_id = $1',
    [args.userId],
  );
  return rows[0]?.root ?? null;
}

export async function saveLearningMap(
  db: DbClient,
  args: { userId: string; root: TreeNode },
): Promise<void> {
  await db.query(
    `insert into learning_map (user_id, root)
     values ($1, $2)
     on conflict (user_id) do update set root = excluded.root, updated_at = now()`,
    [args.userId, JSON.stringify(args.root)],
  );
}

export async function clearLearningMap(
  db: DbClient,
  args: { userId: string },
): Promise<void> {
  await db.query('delete from learning_map where user_id = $1', [args.userId]);
}