/**
 * 会话状态机里的纯逻辑 —— 抽出来是为了能在 node 环境里直接测，
 * 不必为了几个判断去起 React 渲染环境。
 */

import type { ChatMessage } from '@/lib/db/ai-sessions';

export interface RequestScope {
  id: number;
  sessionId: string;
}

/**
 * 这次异步结果还能不能落地。
 * 三个条件必须同时满足：请求没被取消、还是同一个 requestId、用户还停在原会话。
 */
export function isCurrentRequest(
  req: RequestScope | null,
  id: number,
  activeId: string | null,
  sessionId: string,
): boolean {
  return req !== null && req.id === id && activeId === sessionId;
}

/** 撤销后重算汇总文案，保留「另加入 N 件待办」部分 */
export function retitleForUndo(text: string, remaining: number): string {
  if (remaining === 0) return '已全部撤销';
  const todo = text.match(/，另加入 \d+ 件待办/);
  return `记下 ${remaining} 条${todo ? todo[0] : ''}`;
}

/** 从会话消息里移除某条记录引用，并重算它所在那条消息的标题 */
export function applyUndoToMessages(messages: ChatMessage[], recordId: string): ChatMessage[] {
  return messages.map((m) => {
    if (m.role !== 'record' || !m.records?.some((r) => r.id === recordId)) return m;
    const remaining = m.records.filter((r) => r.id !== recordId);
    return { ...m, records: remaining, text: retitleForUndo(m.text, remaining.length) };
  });
}
