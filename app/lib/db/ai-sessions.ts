/**
 * AI 会话读写。
 */

import type { DbClient } from './client';
import { recordChange } from './changes';
import type { AgentMeta, MessageSource } from '@/lib/agent/types';
import { isRemote, remote } from '@/lib/data/remote';

export interface ChatRecordRef {
  id: string;
  title: string | null;
  domain: string;
  kind: string;
  /** 模型不确定，值得让用户看一眼 */
  needsReview?: boolean;
}

export interface ChatMessage {
  role: 'user' | 'ai' | 'record';
  text: string;
  error?: boolean;
  /** role = 'record' 时带上这次拆出来的记录 */
  records?: ChatRecordRef[];
  /** 联网回答引用的来源；旧消息没有这个字段，照常渲染 */
  sources?: MessageSource[];
  /** 这一轮 agent 怎么跑的（模式、查询词、轮数、耗时） */
  agent?: AgentMeta;
  /** 毫秒时间戳 */
  at: number;
}

export interface SessionRow {
  id: string;
  title: string;
  messages: ChatMessage[];
  created_at: string;
  updated_at: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  count: number;
  updated_at: string;
}

export interface SessionWithMessages {
  id: string;
  title: string;
  messages: ChatMessage[];
  updated_at: string;
}

/** 连消息一起取 —— 日报要从消息里捞联网回答 */
export async function listSessionsWithMessages(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<SessionWithMessages[]> {
  if (isRemote(db)) return remote('ai-sessions.listSessionsWithMessages', args);
  return db.query<SessionWithMessages>(
    `select id, title, messages, updated_at
       from ai_session
      where user_id = $1
      order by updated_at desc
      limit $2`,
    [args.userId, Math.min(args.limit ?? 120, 300)],
  );
}

/** 列表不取消息体，只给标题和条数 */
export async function listSessions(
  db: DbClient,
  userId: string,
  limit = 50,
): Promise<SessionSummary[]> {
  if (isRemote(db)) return remote('ai-sessions.listSessions', { userId, limit });
  return db.query<SessionSummary>(
    `select id, title,
            coalesce(jsonb_array_length(messages), 0) as count,
            updated_at
       from ai_session
      where user_id = $1
      order by updated_at desc
      limit $2`,
    [userId, limit],
  );
}

export async function getSession(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<SessionRow | null> {
  if (isRemote(db)) return remote('ai-sessions.getSession', args);
  const rows = await db.query<SessionRow>(
    'select id, title, messages, created_at, updated_at from ai_session where id = $2 and user_id = $1',
    [args.userId, args.id],
  );
  return rows[0] ?? null;
}

export async function createSession(
  db: DbClient,
  args: { userId: string; title?: string },
): Promise<{ id: string }> {
  if (isRemote(db)) return remote('ai-sessions.createSession', args);
  const rows = await db.query<{ id: string }>(
    'insert into ai_session (user_id, title) values ($1, $2) returning id',
    [args.userId, (args.title ?? '新对话').slice(0, 60)],
  );
  const id = rows[0].id;
  await recordChange(db, {
    userId: args.userId,
    tbl: 'ai_session',
    rowId: id,
    op: 'upsert',
    fields: { title: (args.title ?? '新对话').slice(0, 60), messages: [] },
  });
  return { id };
}

/** 整段覆盖写入 —— 会话短，比增量合并简单可靠 */
export async function saveMessages(
  db: DbClient,
  args: { userId: string; id: string; messages: ChatMessage[]; title?: string },
): Promise<void> {
  if (isRemote(db)) return remote('ai-sessions.saveMessages', args);
  await db.query(
    `update ai_session
        set messages = $3::jsonb,
            title = coalesce($4, title),
            updated_at = now()
      where id = $2 and user_id = $1`,
    [args.userId, args.id, JSON.stringify(args.messages), args.title ?? null],
  );

  const fields: Record<string, unknown> = { messages: args.messages };
  if (args.title !== undefined) fields.title = args.title;
  await recordChange(db, {
    userId: args.userId,
    tbl: 'ai_session',
    rowId: args.id,
    op: 'upsert',
    fields,
  });
}

export async function renameSession(
  db: DbClient,
  args: { userId: string; id: string; title: string },
): Promise<void> {
  if (isRemote(db)) return remote('ai-sessions.renameSession', args);
  await db.query(
    'update ai_session set title = $3, updated_at = now() where id = $2 and user_id = $1',
    [args.userId, args.id, args.title.slice(0, 60)],
  );
}

export async function deleteSession(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  if (isRemote(db)) return remote('ai-sessions.deleteSession', args);
  await db.query('delete from ai_session where id = $2 and user_id = $1', [
    args.userId,
    args.id,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'ai_session',
    rowId: args.id,
    op: 'delete',
  });
}

/** 从第一条用户消息生成标题 */
export function titleFrom(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === 'user');
  if (!first) return '新对话';
  const t = first.text.replace(/\s+/g, ' ').trim();
  return t.length > 18 ? `${t.slice(0, 18)}…` : t || '新对话';
}