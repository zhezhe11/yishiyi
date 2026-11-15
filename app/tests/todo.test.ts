/**
 * 待办。
 *
 * 重点锁「与数据互通」这条：完成的待办会写一条 goal / habit_checkin 记录，
 * 撤销完成要把它软删掉 —— 既不能在时间轴上留幽灵，也不能删错。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  addTodo,
  deleteTodo,
  listTodos,
  markDone,
  markUndone,
  todoStats,
} from '@/lib/db/todos';
import { insertRecord, listRecords, softDeleteRecord } from '@/lib/db/records';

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
    [`todo${seq}@example.com`],
  );
  userId = rows[0].id;
});

/** 模拟完成时写出的那条记录 */
async function writeCheckin(title: string): Promise<string> {
  const { id } = await insertRecord(db, {
    userId,
    domain: 'goal',
    kind: 'habit_checkin',
    occurredAt: new Date(),
    title,
    payload: { title, goalType: 'habit', cadence: 'once' },
  });
  return id;
}

describe('待办本身', () => {
  it('添加时去掉首尾空白', async () => {
    await addTodo(db, { userId, title: '  写周报  ' });
    const [todo] = await listTodos(db, { userId });
    expect(todo.title).toBe('写周报');
    expect(todo.done_at).toBeNull();
    expect(todo.record_id).toBeNull();
  });

  it('空内容不落库', async () => {
    await expect(addTodo(db, { userId, title: '   ' })).rejects.toThrow(
      '待办内容不能为空',
    );
    expect(await listTodos(db, { userId })).toHaveLength(0);
  });

  it('未完成的排在前面，完成的跟在后面', async () => {
    const a = await addTodo(db, { userId, title: 'A' });
    await addTodo(db, { userId, title: 'B' });
    await markDone(db, { userId, id: a.id, recordId: null });

    const list = await listTodos(db, { userId });
    expect(list.map((t) => t.title)).toEqual(['B', 'A']);
  });

  it('删除', async () => {
    const { id } = await addTodo(db, { userId, title: '删掉' });
    await deleteTodo(db, { userId, id });
    expect(await listTodos(db, { userId })).toHaveLength(0);
  });

  it('统计：未完成 / 今天完成 / 总数', async () => {
    const a = await addTodo(db, { userId, title: 'A' });
    await addTodo(db, { userId, title: 'B' });
    await markDone(db, { userId, id: a.id, recordId: null });

    const s = await todoStats(db, { userId });
    expect(s).toEqual({ open: 1, doneToday: 1, total: 2 });
  });

  it('删不掉别人的待办', async () => {
    const mine = await addTodo(db, { userId, title: '我的' });
    const rows = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-todo@example.com') returning id",
    );
    await deleteTodo(db, { userId: rows[0].id, id: mine.id });
    expect(await listTodos(db, { userId })).toHaveLength(1);
  });
});

describe('与记录互通', () => {
  it('完成时把记录 id 记下来', async () => {
    const { id } = await addTodo(db, { userId, title: '做二十个俯卧撑' });
    const recordId = await writeCheckin('做二十个俯卧撑');
    await markDone(db, { userId, id, recordId });

    const [todo] = await listTodos(db, { userId });
    expect(todo.done_at).not.toBeNull();
    expect(todo.record_id).toBe(recordId);
  });

  it('完成的待办在记录表里能看到一条 goal 记录', async () => {
    const { id } = await addTodo(db, { userId, title: '读十页书' });
    const recordId = await writeCheckin('读十页书');
    await markDone(db, { userId, id, recordId });

    const records = await listRecords(db, { userId });
    expect(records).toHaveLength(1);
    expect(records[0].domain).toBe('goal');
    expect(records[0].kind).toBe('habit_checkin');
    expect(records[0].title).toBe('读十页书');
  });

  it('撤销完成：状态清空，记录软删（时间轴上不留幽灵）', async () => {
    const { id } = await addTodo(db, { userId, title: '倒垃圾' });
    const recordId = await writeCheckin('倒垃圾');
    await markDone(db, { userId, id, recordId });

    await softDeleteRecord(db, { userId, id: recordId });
    await markUndone(db, { userId, id });

    const [todo] = await listTodos(db, { userId });
    expect(todo.done_at).toBeNull();
    expect(todo.record_id).toBeNull();
    // 列表默认不含已删记录
    expect(await listRecords(db, { userId })).toHaveLength(0);
  });

  it('重复完成不会写出第二条记录 —— 状态已经在那儿了', async () => {
    const { id } = await addTodo(db, { userId, title: '重复' });
    const r1 = await writeCheckin('重复');
    await markDone(db, { userId, id, recordId: r1 });
    // 再标一次：调用方不该再写记录，这里验的是数据层不会自己造记录
    await markDone(db, { userId, id, recordId: r1 });
    expect(await listRecords(db, { userId })).toHaveLength(1);
  });
});
