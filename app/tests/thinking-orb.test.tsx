/**
 * 思考指示器来自 thinking-orbs 包（2D canvas）。这里确认它真的挂进了气泡。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AiMessageList } from '@/components/ai/AiMessageList';

function render(busy: boolean, status: Parameters<typeof AiMessageList>[0]['status']) {
  return renderToStaticMarkup(
    <AiMessageList
      messages={[]}
      entities={[]}
      status={status}
      busy={busy}
      undoing={null}
      onUndo={() => undefined}
      onOpenEntity={() => undefined}
      empty={<div />}
    />,
  );
}

describe('思考指示器', () => {
  it('等待时渲染 canvas 光球，而不是三个圆点', () => {
    const html = render(true, 'parsing');
    expect(html).toContain('<canvas');
    expect(html).toContain('ai-thinking');
    expect(html).not.toContain('ai-typing');
  });

  it('不同阶段给出不同状态', () => {
    const parsing = render(true, 'parsing');
    const answering = render(true, 'answering');
    expect(parsing).not.toBe(answering);
  });

  it('空闲时不渲染光球', () => {
    expect(render(false, 'success')).not.toContain('<canvas');
  });
});
