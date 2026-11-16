/**
 * 学习导图的存取。一个人一张。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  clearLearningMap,
  getLearningMap,
  saveLearningMap,
} from '@/lib/db/learning-map';
import type { TreeNode } from '@/lib/mindmap/layout';

let db: PgliteDbClient;
let userId: string;
let seq = 0;

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  seq += 1;
  const rows = await db.query<{ id: string }>(
    'insert into app_user (email) values ($1) returning id',
    [`lm${seq}@example.com`],
  );
  userId = rows[0].id;
});

const tree: TreeNode = {
  name: '我的学习',
  children: [
    { name: '技术', children: [{ name: 'Rust' }] },
    { name: '产品' },
  ],
};

describe('学习导图', () => {
  it('没存过返回 null', async () => {
    expect(await getLearningMap(db, { userId })).toBeNull();
  });

  it('存了能原样读回来', async () => {
    await saveLearningMap(db, { userId, root: tree });
    expect(await getLearningMap(db, { userId })).toEqual(tree);
  });

  it('再存是覆盖，不是新增', async () => {
    await saveLearningMap(db, { userId, root: tree });
    await saveLearningMap(db, { userId, root: { name: '新的一张' } });
    expect((await getLearningMap(db, { userId }))?.name).toBe('新的一张');
  });

  it('清空后回到 null', async () => {
    await saveLearningMap(db, { userId, root: tree });
    await clearLearningMap(db, { userId });
    expect(await getLearningMap(db, { userId })).toBeNull();
  });

  it('不同的人互不影响', async () => {
    await saveLearningMap(db, { userId, root: tree });
    const rows = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-lm@example.com') returning id",
    );
    expect(await getLearningMap(db, { userId: rows[0].id })).toBeNull();
  });
});
