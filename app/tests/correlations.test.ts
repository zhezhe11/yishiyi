/**
 * 相关性存档。
 *
 * 对比台算出来的关系要留下来 —— 否则关掉页面就没了，
 * 图上那条「状态 ↔ 健身」永远只是一句概念。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  MIN_SAMPLES_TO_KEEP,
  clearCorrelations,
  listCorrelations,
  saveCorrelations,
} from '@/lib/db/correlations';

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
    [`corr${seq}@example.com`],
  );
  userId = rows[0].id;
});

const pair = (a: string, b: string, r = 0.6, n = 14, lagDays = 0) => ({
  a,
  b,
  r,
  n,
  lagDays,
});

describe('相关性存档', () => {
  it('存进去能读回来', async () => {
    await saveCorrelations(db, {
      userId,
      pairs: [pair('state.sleep', 'sport.duration_min', 0.62, 14)],
    });

    const list = await listCorrelations(db, { userId });
    expect(list).toHaveLength(1);
    expect(list[0].metric_a).toBe('sport.duration_min'); // 字典序归一
    expect(list[0].metric_b).toBe('state.sleep');
    expect(list[0].r).toBeCloseTo(0.62, 4);
    expect(list[0].n).toBe(14);
  });

  it('样本太少的关系不存 —— 存了也是噪声', async () => {
    const saved = await saveCorrelations(db, {
      userId,
      pairs: [pair('state.mood', 'sport.duration_min', 0.9, MIN_SAMPLES_TO_KEEP - 1)],
    });
    expect(saved).toBe(0);
    expect(await listCorrelations(db, { userId })).toHaveLength(0);
  });

  it('同一对指标正反各存一次 → 只留一条', async () => {
    await saveCorrelations(db, { userId, pairs: [pair('state.sleep', 'state.mood', 0.3, 14)] });
    await saveCorrelations(db, { userId, pairs: [pair('state.mood', 'state.sleep', 0.5, 20)] });

    const list = await listCorrelations(db, { userId });
    expect(list).toHaveLength(1);
    // 第二次覆盖了第一次的值
    expect(list[0].r).toBeCloseTo(0.5, 4);
    expect(list[0].n).toBe(20);
  });

  it('不同滞后分别存 —— 它们是不同的发现', async () => {
    await saveCorrelations(db, {
      userId,
      pairs: [
        pair('state.sleep', 'state.energy', 0.4, 14, 0),
        pair('state.sleep', 'state.energy', 0.7, 14, 2),
      ],
    });
    expect(await listCorrelations(db, { userId })).toHaveLength(2);
  });

  it('按相关强度排 —— 最强的在最上面', async () => {
    await saveCorrelations(db, {
      userId,
      pairs: [
        pair('a.x', 'b.y', 0.2, 14),
        pair('c.x', 'd.y', -0.85, 14),
        pair('e.x', 'f.y', 0.55, 14),
      ],
    });
    const list = await listCorrelations(db, { userId });
    expect(Math.abs(list[0].r)).toBeCloseTo(0.85, 4);
    expect(Math.abs(list[1].r)).toBeCloseTo(0.55, 4);
  });

  it('清空', async () => {
    await saveCorrelations(db, { userId, pairs: [pair('a.x', 'b.y', 0.6, 14)] });
    await clearCorrelations(db, { userId });
    expect(await listCorrelations(db, { userId })).toHaveLength(0);
  });

  it('不串用户', async () => {
    await saveCorrelations(db, { userId, pairs: [pair('a.x', 'b.y', 0.6, 14)] });
    const other = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-corr@example.com') returning id",
    );
    expect(await listCorrelations(db, { userId: other[0].id })).toHaveLength(0);
  });
});
