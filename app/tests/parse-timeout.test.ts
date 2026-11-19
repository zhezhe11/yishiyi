import { describe, expect, it } from 'vitest';

import { parseNarration } from '@/lib/llm/parse';
import type { LLMProvider } from '@/lib/providers/types';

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
