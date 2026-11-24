/**
 * 学习导图的读写。一个人一张。
 */

import type { DbClient } from './client';
import { recordChange } from './changes';
import type { TreeNode } from '@/lib/mindmap/layout';
import { isRemote, remote } from '@/lib/data/remote';

export async function getLearningMap(
  db: DbClient,
  args: { userId: string },
): Promise<TreeNode | null> {
  if (isRemote(db)) return remote('learning-map.getLearningMap', args);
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
  if (isRemote(db)) return remote('learning-map.saveLearningMap', args);
  await db.query(
    `insert into learning_map (user_id, root)
     values ($1, $2)
     on conflict (user_id) do update set root = excluded.root, updated_at = now()`,
    [args.userId, JSON.stringify(args.root)],
  );

  // 每个用户只有一张学习导图，用 user_id 当行标识
  await recordChange(db, {
    userId: args.userId,
    tbl: 'learning_map',
    rowId: args.userId,
    op: 'upsert',
    fields: { root: args.root },
  });
}

export async function clearLearningMap(
  db: DbClient,
  args: { userId: string },
): Promise<void> {
  if (isRemote(db)) return remote('learning-map.clearLearningMap', args);
  await db.query('delete from learning_map where user_id = $1', [args.userId]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'learning_map',
    rowId: args.userId,
    op: 'delete',
  });
}