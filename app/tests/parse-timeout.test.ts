import { describe, expect, it } from 'vitest';

import { parseNarration } from '@/lib/llm/parse';
import type { LLMProvider } from '@/lib/providers/types';
import { ask, type AiContext } from '@/lib/local/ai';

describe('记录解析时间预算', () => {
  it('模型一直不返回时，在预算内结束而不是一直思考', async () => {
    const provider = {
      parseStructured: () => new Promise(() => undefined),
    } as unknown as LLMProvider;

    const started = Date.now();
    const result = await parseNarration({
      provider,
      model: 'slow-model',
      text: '今天练了肩',
      timeoutMs: 30,
    });

    expect(Date.now() - started).toBeLessThan(500);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('timeout');
    expect(result.error?.message).toContain('仍未完成');
  });
});

describe('普通对话时间预算', () => {
  it('被当成提问时也不会一直加载', async () => {
    const provider = {
      complete: () => new Promise(() => undefined),
    } as unknown as LLMProvider;
    const ctx: AiContext = {
      ready: true,
      provider,
      providerName: '测试',
      tier: 'trusted',
      models: { parse: 'slow-model' },
    };

    const started = Date.now();
    const result = await ask(ctx, {
      purpose: 'parse',
      messages: [{ role: 'user', content: '你好' }],
      timeoutMs: 30,
    });

    expect(Date.now() - started).toBeLessThan(500);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('仍未完成');
  });
});
