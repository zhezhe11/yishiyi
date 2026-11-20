import { describe, expect, it } from 'vitest';

import { parseNarration } from '@/lib/llm/parse';
import { ask, type AiContext } from '@/lib/local/ai';
import type { LLMProvider, StructuredResult } from '@/lib/providers/types';

const envelope = {
  intent: 'record' as const,
  domain: 'sport' as const,
  confidence: 0.9,
  records: [
    {
      kind: 'lift',
      occurredAt: '2026-11-20T08:00:00+08:00',
      fields: { sport: 'lift', durationMin: 30 },
      confidence: 0.9,
    },
  ],
  clarifications: [],
};

describe('解析不再有 30 秒硬截断', () => {
  it('慢模型只要最终返回就能拿到结果', async () => {
    const provider = {
      parseStructured: () =>
        new Promise<StructuredResult<unknown>>((resolve) =>
          setTimeout(
            () => resolve({ value: envelope, level: 'tool', raw: '{}', latencyMs: 400 }),
            150,
          ),
        ),
    } as unknown as LLMProvider;

    // 150ms 远超旧的 30ms 测试预算；现在不该被截断
    const result = await parseNarration({ provider, model: 'slow', text: '练了肩' });
    expect(result.ok).toBe(true);
    expect(result.envelope?.records).toHaveLength(1);
  });

  it('用户取消仍然立即中断解析', async () => {
    const ctrl = new AbortController();
    const provider = {
      parseStructured: ({ signal }: { signal?: AbortSignal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }),
    } as unknown as LLMProvider;

    const p = parseNarration({ provider, model: 'm', text: '练了肩', signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toThrow('aborted');
  });
});

describe('普通对话仍有 45 秒预算', () => {
  it('模型一直不返回时不会一直加载', async () => {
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
