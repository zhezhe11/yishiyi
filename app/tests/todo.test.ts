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
  listOpenTodosForDomains,
  listTodos,
  markDone,
  markUndone,
  todoStats,
} from '@/lib/db/todos';
import {
  completeTodo,
  payloadFor,
  recordTargetFor,
  undoTodo,
} from '@/lib/local/todo-actions';
import { insertRecord, listRecords, softDeleteRecord } from '@/lib/db/records';
import type { Domain } from '@/lib/domain/types';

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

describe('归属模块', () => {
  it('带模块与预填字段写入', async () => {
    await addTodo(db, {
      userId,
      title: '跑 5 公里',
      domain: 'sport',
      kind: 'run',
      payload: { distanceKm: 5 },
    });
    const [t] = await listTodos(db, { userId });
    expect(t.domain).toBe('sport');
    expect(t.kind).toBe('run');
    expect(t.payload).toEqual({ distanceKm: 5 });
  });

  it('不挂模块也能写，payload 为空对象', async () => {
    await addTodo(db, { userId, title: '随手一件事' });
    const [t] = await listTodos(db, { userId });
    expect(t.domain).toBeNull();
    expect(t.payload).toEqual({});
  });

  it('按模块取未完成 —— 别的模块和已完成都不算', async () => {
    const a = await addTodo(db, { userId, title: '健身 A', domain: 'sport' });
    await addTodo(db, { userId, title: '阅读 B', domain: 'reading' });
    await addTodo(db, { userId, title: '没归模块' });
    await markDone(db, { userId, id: a.id, recordId: null });

    const sport = await listOpenTodosForDomains(db, { userId, domains: ['sport'] });
    expect(sport).toHaveLength(0); // A 已完成

    const reading = await listOpenTodosForDomains(db, { userId, domains: ['reading'] });
    expect(reading.map((t) => t.title)).toEqual(['阅读 B']);
  });

  it('多个模块一起取', async () => {
    await addTodo(db, { userId, title: 'A', domain: 'sport' });
    await addTodo(db, { userId, title: 'B', domain: 'state' });
    await addTodo(db, { userId, title: 'C', domain: 'reading' });
    const list = await listOpenTodosForDomains(db, {
      userId,
      domains: ['sport', 'state'],
    });
    expect(list.map((t) => t.title).sort()).toEqual(['A', 'B']);
  });
});

describe('完成时写哪条记录', () => {
  function deps() {
    return {
      db,
      userId,
      add: async (input: {
        domain: Domain;
        kind: string;
        occurredAt: Date;
        title: string;
        payload: Record<string, unknown>;
        note?: string | null;
      }) => (await insertRecord(db, { userId, ...input })).id,
      refresh: async () => {},
    };
  }

  async function makeTodo(over: {
    domain?: string | null;
    kind?: string | null;
    payload?: Record<string, unknown>;
    title?: string;
    note?: string | null;
  }) {
    const { id } = await addTodo(db, { userId, title: over.title ?? '练肩', ...over });
    const [t] = (await listTodos(db, { userId })).filter((x) => x.id === id);
    return t;
  }

  it('挂了模块 → 写那个域的记录，预填字段带进去', async () => {
    const t = await makeTodo({
      domain: 'sport',
      kind: 'lift',
      payload: { durationMin: 40 },
    });
    await completeTodo(deps(), t);

    const rows = await listRecords(db, { userId });
    expect(rows).toHaveLength(1);
    expect(rows[0].domain).toBe('sport');
    expect(rows[0].kind).toBe('lift');
    expect(rows[0].payload).toMatchObject({ title: '练肩', durationMin: 40 });
  });

  it('没挂模块 → 仍然写 goal / habit_checkin', async () => {
    const t = await makeTodo({});
    await completeTodo(deps(), t);

    const rows = await listRecords(db, { userId });
    expect(rows[0].domain).toBe('goal');
    expect(rows[0].kind).toBe('habit_checkin');
    expect(rows[0].payload).toMatchObject({ goalType: 'habit', cadence: 'once' });
  });

  it('kind 不在这个域里 → 退回该域第一个', () => {
    const t = { domain: 'sport', kind: '不存在的类型' } as never;
    expect(recordTargetFor(t)).toEqual({ domain: 'sport', kind: 'run' });
  });

  it('payload 里的预填优先于默认值', () => {
    const t = { domain: null, title: 'X', payload: { cadence: 'daily' } } as never;
    expect(payloadFor(t)).toMatchObject({ title: 'X', cadence: 'daily', goalType: 'habit' });
  });

  it('完成后再撤销：记录软删、待办回到未完成', async () => {
    const t = await makeTodo({ domain: 'sport', kind: 'run' });
    await completeTodo(deps(), t);

    const done = (await listTodos(db, { userId }))[0];
    expect(done.record_id).not.toBeNull();

    await undoTodo(deps(), done);
    const back = (await listTodos(db, { userId }))[0];
    expect(back.done_at).toBeNull();
    expect(back.record_id).toBeNull();
    expect(await listRecords(db, { userId })).toHaveLength(0);
  });
});
