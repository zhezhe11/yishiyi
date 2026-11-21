/**
 * 变更日志。
 *
 * 这是同步的地基：只要有一次写入没留痕，那一次改动就永远同步不过去。
 * 所以每个写入口都要有测试盯着。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { insertRecord, softDeleteRecord, updateRecord } from '@/lib/db/records';
import { addTodo, deleteTodo, markDone, markUndone } from '@/lib/db/todos';
import { createSession, deleteSession, saveMessages } from '@/lib/db/ai-sessions';
import { addNote, createBookMap, deleteBookMap } from '@/lib/db/book-notes';
import { addFeed, addInterest, markRead, saveItems, setStarred } from '@/lib/db/feeds';
import { saveLearningMap } from '@/lib/db/learning-map';
import { deviceId, recordChange } from '@/lib/db/changes';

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
    [`chg${seq}@example.com`],
  );
  userId = rows[0].id;
});

interface ChangeRow {
  tbl: string;
  row_id: string;
  op: string;
  fields: Record<string, unknown>;
  device_id: string;
  hlc: { ms: number; c: number; node: string };
}

async function changes(): Promise<ChangeRow[]> {
  return db.query<ChangeRow>(
    `select tbl, row_id, op, fields, device_id, hlc
       from sync_change where user_id = $1 order by seq`,
    [userId],
  );
}

describe('设备与时钟', () => {
  it('设备 id 稳定', () => {
    expect(deviceId()).toBe(deviceId());
  });

  it('HLC 单调递增', async () => {
    // row_id 是 uuid 列，测试也要用合法 uuid
    const idA = '00000000-0000-4000-8000-000000000001';
    const idB = '00000000-0000-4000-8000-000000000002';
    await recordChange(db, { userId, tbl: 'todo', rowId: idA, op: 'upsert' });
    await recordChange(db, { userId, tbl: 'todo', rowId: idB, op: 'upsert' });

    const rows = await changes();
    expect(rows).toHaveLength(2);
    const [a, b] = rows.map((r) => r.hlc);
    expect(b.ms > a.ms || (b.ms === a.ms && b.c > a.c)).toBe(true);
  });

  it('每条变更都带设备 id', async () => {
    await recordChange(db, {
      userId,
      tbl: 'todo',
      rowId: '00000000-0000-4000-8000-000000000003',
      op: 'upsert',
    });
    const [row] = await changes();
    expect(row.device_id).toBe(deviceId());
    expect(row.hlc.node).toBe(deviceId());
  });
});

describe('记录', () => {
  it('新增写一条 upsert', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'geo',
      kind: 'visit',
      occurredAt: new Date('2026-11-01T08:00:00Z'),
      title: '泉州',
      payload: { place: '泉州' },
    });

    const rows = await changes();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tbl: 'record', row_id: id, op: 'upsert' });
    expect(rows[0].fields).toMatchObject({ domain: 'geo', title: '泉州' });
  });

  it('skipChangeLog 的写入不记 —— 导入/解析自己会记', async () => {
    await insertRecord(db, {
      userId,
      domain: 'geo',
      kind: 'visit',
      occurredAt: new Date(),
      payload: {},
      skipChangeLog: true,
    });
    expect(await changes()).toHaveLength(0);
  });

  it('编辑只记改过的字段', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'geo',
      kind: 'visit',
      occurredAt: new Date(),
      title: '旧标题',
      payload: { place: '泉州' },
    });

    await updateRecord(db, { userId, id, title: '新标题' });

    const rows = await changes();
    expect(rows).toHaveLength(2);
    expect(rows[1].fields).toEqual({ title: '新标题' });
  });

  it('删除记一条 delete', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'geo',
      kind: 'visit',
      occurredAt: new Date(),
      payload: {},
    });
    await softDeleteRecord(db, { userId, id });

    const rows = await changes();
    expect(rows[1]).toMatchObject({ tbl: 'record', op: 'delete', row_id: id });
  });
});

describe('待办', () => {
  it('新增 / 完成 / 撤销 / 删除 各留一条', async () => {
    const { id } = await addTodo(db, { userId, title: '写周报' });
    await markDone(db, { userId, id, recordId: null });
    await markUndone(db, { userId, id });
    await deleteTodo(db, { userId, id });

    const rows = await changes();
    expect(rows.map((r) => r.op)).toEqual(['upsert', 'upsert', 'upsert', 'delete']);
    expect(rows[0].fields).toMatchObject({ title: '写周报' });
    expect(rows[1].fields).toMatchObject({ record_id: null });
    expect(rows[2].fields).toEqual({ done_at: null, record_id: null });
  });
});

describe('其它写入', () => {
  it('AI 会话', async () => {
    const { id } = await createSession(db, { userId });
    await saveMessages(db, {
      userId,
      id,
      messages: [{ role: 'user', text: '你好', at: 1 }],
      title: '你好',
    });
    await deleteSession(db, { userId, id });

    const rows = await changes();
    expect(rows.map((r) => r.tbl)).toEqual(['ai_session', 'ai_session', 'ai_session']);
    expect(rows[1].fields).toMatchObject({ title: '你好' });
    expect(rows[2].op).toBe('delete');
  });

  it('书本笔记与导图', async () => {
    await addNote(db, { userId, bookKey: '书::作者', body: '一句笔记' });
    const { id: mapId } = await createBookMap(db, {
      userId,
      bookKey: '书::作者',
      title: '导图',
      root: { name: '书' },
    });
    await deleteBookMap(db, { userId, mapId });

    const rows = await changes();
    expect(rows.map((r) => r.tbl)).toEqual(['book_note', 'book_map', 'book_map']);
    expect(rows[1].fields).toMatchObject({ title: '导图' });
  });

  it('日报：领域、订阅源、条目', async () => {
    const { id: interestId } = await addInterest(db, { userId, name: 'Rust' });
    const { id: feedId } = await addFeed(db, {
      userId,
      interestId,
      title: 'Rust Blog',
      url: 'https://blog.rust-lang.org/feed.xml',
    });
    await saveItems(db, {
      userId,
      feedId,
      items: [
        {
          title: '一篇',
          link: 'https://example.com/a',
          guid: 'a',
          summary: '',
          author: null,
          publishedAt: null,
        },
      ],
    });
    const [item] = await db.query<{ id: string }>(
      'select id from feed_item where user_id = $1',
      [userId],
    );
    await markRead(db, { userId, id: item.id, read: true });
    await setStarred(db, { userId, id: item.id, starred: true });

    const rows = await changes();
    expect(rows.map((r) => r.tbl)).toEqual([
      'interest',
      'feed',
      'feed_item',
      'feed_item',
      'feed_item',
    ]);
    expect(rows[3].fields).toMatchObject({ read_at: expect.any(String) });
    expect(rows[4].fields).toEqual({ starred: true });
  });

  it('学习导图用 user_id 当行标识', async () => {
    await saveLearningMap(db, { userId, root: { name: '学习' } });
    const [row] = await changes();
    expect(row).toMatchObject({ tbl: 'learning_map', row_id: userId, op: 'upsert' });
  });
});
