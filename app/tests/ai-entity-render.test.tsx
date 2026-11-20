/**
 * AI 回答里的实体链接 —— 渲染层验证。
 * 用 renderToStaticMarkup，不需要浏览器。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AiMessageList } from '@/components/ai/AiMessageList';
import type { ChatMessage } from '@/lib/db/ai-sessions';

function render(messages: ChatMessage[], entities: Array<{ id: string; name: string; type: string }>) {
  return renderToStaticMarkup(
    <AiMessageList
      messages={messages}
      entities={entities}
      status="success"
      busy={false}
      undoing={null}
      onUndo={() => undefined}
      onOpenEntity={() => undefined}
      empty={<div />}
    />,
  );
}

const ai = (text: string): ChatMessage => ({ role: 'ai', text, at: 1 });

describe('回答里的实体', () => {
  it('已知城市变成可点按钮', () => {
    const html = render([ai('你去过泉州和成都。')], [
      { id: 'q', name: '泉州', type: 'place' },
      { id: 'c', name: '成都', type: 'place' },
    ]);
    expect(html).toContain('ai-entity-link');
    expect(html).toContain('t-place');
    expect(html).toContain('泉州');
    // 每个城市一个按钮
    expect(html.match(/ai-entity-link/g)?.length).toBe(2);
  });

  it('没提到任何已知实体时原样显示', () => {
    const html = render([ai('你今天状态不错。')], [{ id: 'q', name: '泉州', type: 'place' }]);
    expect(html).not.toContain('ai-entity-link');
    expect(html).toContain('你今天状态不错。');
  });

  it('错误消息不变成链接', () => {
    const html = render(
      [{ role: 'ai', text: '连不上泉州', error: true, at: 1 }],
      [{ id: 'q', name: '泉州', type: 'place' }],
    );
    expect(html).not.toContain('ai-entity-link');
  });

  it('用户自己说的话不会被改成链接', () => {
    const html = render([{ role: 'user', text: '我去过泉州吗', at: 1 }], [
      { id: 'q', name: '泉州', type: 'place' },
    ]);
    expect(html).not.toContain('ai-entity-link');
  });
});
