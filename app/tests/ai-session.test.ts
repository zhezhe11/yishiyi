/**
 * AI 会话：创建、保存、列表、删除。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  saveMessages,
  titleFrom,
  type ChatMessage,
} from '@/lib/db/ai-sessions';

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
    [`ai${seq}@example.com`],
  );
  userId = rows[0].id;
});

const msg = (role: 'user' | 'ai', text: string): ChatMessage => ({
  role,
  text,
  at: 1_700_000_000_000,
});

describe('会话', () => {
  it('新建后能读到空消息列表', async () => {
    const { id } = await createSession(db, { userId });
    const s = await getSession(db, { userId, id });
    expect(s?.title).toBe('新对话');
    expect(s?.messages).toEqual([]);
  });

  it('保存消息并读回', async () => {
    const { id } = await createSession(db, { userId });
    const messages = [msg('user', '我去过哪些城市？'), msg('ai', '泉州、成都、厦门')];
    await saveMessages(db, { userId, id, messages, title: titleFrom(messages) });

    const s = await getSession(db, { userId, id });
    expect(s?.messages).toHaveLength(2);
    expect(s?.messages[1].text).toBe('泉州、成都、厦门');
    expect(s?.title).toBe('我去过哪些城市？');
  });

  it('列表按更新时间倒序，带条数', async () => {
    const a = await createSession(db, { userId });
    await new Promise((r) => setTimeout(r, 10));
    const b = await createSession(db, { userId });
    await saveMessages(db, { userId, id: b.id, messages: [msg('user', '第二个')] });

    const list = await listSessions(db, userId);
    expect(list[0].id).toBe(b.id);
    expect(list[0].count).toBe(1);
    expect(list[1].id).toBe(a.id);
  });

  it('删除会话', async () => {
    const { id } = await createSession(db, { userId });
    await saveMessages(db, { userId, id, messages: [msg('user', '删掉我')] });

    await deleteSession(db, { userId, id });
    expect(await getSession(db, { userId, id })).toBeNull();
    expect(await listSessions(db, userId)).toHaveLength(0);
  });

  it('删不掉别人的会话', async () => {
    const mine = await createSession(db, { userId });
    const rows = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other@example.com') returning id",
    );
    const other = rows[0].id;

    await deleteSession(db, { userId: other, id: mine.id });
    expect(await getSession(db, { userId, id: mine.id })).not.toBeNull();
  });
});

describe('会话标题', () => {
  it('取第一条用户消息', () => {
    expect(titleFrom([msg('ai', '你好'), msg('user', '  这个月练了几次  ')])).toBe(
      '这个月练了几次',
    );
  });

  it('太长就截断', () => {
    const long = '一'.repeat(50);
    expect(titleFrom([msg('user', long)])).toBe(`${'一'.repeat(18)}…`);
  });

  it('没有用户消息时用默认标题', () => {
    expect(titleFrom([])).toBe('新对话');
    expect(titleFrom([msg('ai', '你好')])).toBe('新对话');
  });
});