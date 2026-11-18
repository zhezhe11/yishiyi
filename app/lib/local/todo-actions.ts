/**
 * 待办的「完成 / 撤销」。
 *
 * 两个地方要用（首页的待办卡、各模块页嵌的待办块），所以抽出来。
 * 完成时的关键是：**挂了模块就写那个模块的记录**，没挂才退回 goal ——
 * 这样健身待办一完成就进了健身页的训练量、时间轴和相关性分析。
 */

import type { DbClient } from '@/lib/db/client';
import { markDone, markUndone, type TodoRow } from '@/lib/db/todos';
import { softDeleteRecord } from '@/lib/db/records';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';

export interface TodoDeps {
  db: DbClient;
  userId: string;
  add: (input: {
    domain: Domain;
    kind: string;
    occurredAt: Date;
    title: string;
    payload: Record<string, unknown>;
    note?: string | null;
  }) => Promise<string>;
  refresh: () => Promise<void>;
}

/** 待办该写成哪条记录 */
export function recordTargetFor(todo: TodoRow): { domain: Domain; kind: string } {
  const domain = (todo.domain ?? 'goal') as Domain;

  // kind 不认识（域改过、或者数据是手改的）就退回该域的第一个
  const kinds = DOMAIN_KINDS[domain];
  const fallback = domain === 'goal' ? 'habit_checkin' : kinds[0];
  const kind = todo.kind && kinds.includes(todo.kind) ? todo.kind : fallback;

  return { domain, kind };
}

export function payloadFor(todo: TodoRow): Record<string, unknown> {
  const base = todo.domain
    ? { title: todo.title }
    : { title: todo.title, goalType: 'habit', cadence: 'once' };

  return { ...base, ...(todo.payload ?? {}) };
}

export async function completeTodo(deps: TodoDeps, todo: TodoRow): Promise<string> {
  const target = recordTargetFor(todo);

  // 先写记录拿到 id，再标记完成 —— 反过来中途失败会留下「显示完成但时间轴上没有」
  const recordId = await deps.add({
    domain: target.domain,
    kind: target.kind,
    occurredAt: new Date(),
    title: todo.title,
    payload: payloadFor(todo),
    note: todo.note,
  });

  await markDone(deps.db, { userId: deps.userId, id: todo.id, recordId });
  return recordId;
}

export async function undoTodo(deps: TodoDeps, todo: TodoRow): Promise<void> {
  if (todo.record_id) {
    await softDeleteRecord(deps.db, { userId: deps.userId, id: todo.record_id });
    await deps.refresh();
  }
  await markUndone(deps.db, { userId: deps.userId, id: todo.id });
}
