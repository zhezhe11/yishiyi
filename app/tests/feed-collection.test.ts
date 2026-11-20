/**
 * 日报收藏 —— 单独存，不进学习记录。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  addFeed,
  addInterest,
  listStarred,
  listItems,
  saveItems,
  saveRanking,
  setItemNote,
  setStarred,
} from '@/lib/db/feeds';

let db: PgliteDbClient;
let userId: string;
let interestId: string;
let feedId: string;
let seq = 0;

async function seedItem(guid: string, title: string): Promise<string> {
  await saveItems(db, {
    userId,
    feedId,
    items: [
      {
        guid,
        title,
        link: `https://example.com/${guid}`,
        summary: '摘要',
        author: '作者',
        publishedAt: '2026-11-20T08:00:00.000Z',
      } as never,
    ],
  });
  const rows = await db.query<{ id: string }>(
    'select id from feed_item where user_id = $1 and guid = $2',
    [userId, guid],
  );
  return rows[0].id;
}

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);
});
afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  seq += 1;
  const u = await db.query<{ id: string }>(
    'insert into app_user (email) values ($1) returning id',
    [`feed${seq}@example.com`],
  );
  userId = u[0].id;
  const it = await addInterest(db, { userId, name: 'Rust', keywords: ['所有权'], dot: '#5FC7A7' });
  interestId = it.id;
  const f = await addFeed(db, { userId, interestId, title: 'Rust Blog', url: 'https://blog.rust-lang.org/feed.xml' });
  feedId = f.id;
});

describe('收藏', () => {
  it('星标写入收藏时间，取消后清空', async () => {
    const id = await seedItem('g1', 'Rust 1.90');
    await setStarred(db, { userId, id, starred: true });

    const starred = await listStarred(db, { userId });
    expect(starred).toHaveLength(1);
    expect(starred[0].starred_at).toBeTruthy();
    expect(starred[0].interest_name).toBe('Rust');
    expect(starred[0].feed_title).toBe('Rust Blog');

    await setStarred(db, { userId, id, starred: false });
    expect(await listStarred(db, { userId })).toHaveLength(0);

    const rows = await db.query<{ starred_at: string | null }>(
      'select starred_at from feed_item where id = $1',
      [id],
    );
    expect(rows[0].starred_at).toBeNull();
  });

  it('再收藏不会覆盖第一次的收藏时间', async () => {
    const id = await seedItem('g2', 'Async 入门');
    await setStarred(db, { userId, id, starred: true });
    const first = new Date((await listStarred(db, { userId }))[0].starred_at!).getTime();
    await setStarred(db, { userId, id, starred: true });
    const again = new Date((await listStarred(db, { userId }))[0].starred_at!).getTime();
    expect(again).toBe(first);
  });

  it('心得可以保存和清空', async () => {
    const id = await seedItem('g3', '所有权');
    await setStarred(db, { userId, id, starred: true });

    await setItemNote(db, { userId, id, note: '借用检查本质是别名分析' });
    expect((await listStarred(db, { userId }))[0].note).toBe('借用检查本质是别名分析');

    await setItemNote(db, { userId, id, note: '  ' });
    expect((await listStarred(db, { userId }))[0].note).toBeNull();
  });

  it('收藏只存在 feed_item，不写学习记录', async () => {
    const id = await seedItem('g4', 'Rust 所有权');
    await setStarred(db, { userId, id, starred: true });
    const records = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1',
      [userId],
    );
    expect(records[0].n).toBe('0');
  });
});

describe('AI 精选结果落库', () => {
  it('写入分数与导读，没参与的条目保持原样', async () => {
    const a = await seedItem('p1', '并发模型');
    const b = await seedItem('p2', '所有权');

    const n = await saveRanking(db, {
      userId,
      ranked: [{ id: a, score: 0.92, reason: '和你正在学的并发有关' }],
    });
    expect(n).toBe(1);

    const rows = await listItems(db, { userId });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(a)?.ai_score).toBeCloseTo(0.92);
    expect(byId.get(a)?.ai_reason).toContain('并发');
    expect(byId.get(a)?.ai_ranked_at).toBeTruthy();
    expect(byId.get(b)?.ai_score).toBeNull();
  });

  it('再精选会覆盖上一次的分数', async () => {
    const a = await seedItem('p3', '异步');
    await saveRanking(db, { userId, ranked: [{ id: a, score: 0.2, reason: '旧' }] });
    await saveRanking(db, { userId, ranked: [{ id: a, score: 0.9, reason: '新' }] });
    const [row] = (await listItems(db, { userId })).filter((r) => r.id === a);
    expect(row.ai_score).toBeCloseTo(0.9);
    expect(row.ai_reason).toBe('新');
  });
});
