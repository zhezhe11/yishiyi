import { describe, expect, it } from 'vitest';

import {
  applyUndoToMessages,
  isCurrentRequest,
  retitleForUndo,
} from '@/components/ai/conversation-utils';
import type { ChatMessage } from '@/lib/db/ai-sessions';

describe('isCurrentRequest：过期结果不得落地', () => {
  const req = { id: 3, sessionId: 'A' };

  it('请求已取消（null）', () => {
    expect(isCurrentRequest(null, 3, 'A', 'A')).toBe(false);
  });

  it('requestId 变了 —— 用户又发了一句', () => {
    expect(isCurrentRequest(req, 4, 'A', 'A')).toBe(false);
  });

  it('会话变了 —— 用户切到了 B', () => {
    expect(isCurrentRequest(req, 3, 'B', 'A')).toBe(false);
  });

  it('新对话（activeId=null）时旧结果也不能落地', () => {
    expect(isCurrentRequest(req, 3, null, 'A')).toBe(false);
  });

  it('仍是当前请求且还在原会话', () => {
    expect(isCurrentRequest(req, 3, 'A', 'A')).toBe(true);
  });
});

describe('撤销后的消息', () => {
  const messages: ChatMessage[] = [
    { role: 'user', text: '练了肩读了原则', at: 1 },
    {
      role: 'record',
      text: '记下 2 条，另加入 1 件待办',
      records: [
        { id: 'r1', title: '练肩', domain: 'sport', kind: 'lift' },
        { id: 'r2', title: '原则', domain: 'reading', kind: 'book_read' },
      ],
      at: 2,
    },
  ];

  it('移除被撤销的记录，其它消息不动', () => {
    const next = applyUndoToMessages(messages, 'r1');
    expect(next[1].records?.map((r) => r.id)).toEqual(['r2']);
    expect(next[0]).toBe(messages[0]);
  });

  it('重算条数，保留待办部分', () => {
    const next = applyUndoToMessages(messages, 'r1');
    expect(next[1].text).toBe('记下 1 条，另加入 1 件待办');
  });

  it('全部撤销后显示「已全部撤销」', () => {
    let next = applyUndoToMessages(messages, 'r1');
    next = applyUndoToMessages(next, 'r2');
    expect(next[1].text).toBe('已全部撤销');
    expect(next[1].records).toEqual([]);
  });

  it('不涉及该记录的消息原样保留', () => {
    const next = applyUndoToMessages(messages, '不存在');
    expect(next).toEqual(messages);
  });
});

describe('retitleForUndo', () => {
  it('没有待办部分时不加后缀', () => {
    expect(retitleForUndo('记下 2 条', 1)).toBe('记下 1 条');
  });
  it('剩余 0 条', () => {
    expect(retitleForUndo('记下 1 条', 0)).toBe('已全部撤销');
  });
});
