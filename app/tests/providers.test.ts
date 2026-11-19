/**
 * Provider 适配器与降级链测试。
 * fetch 全部 mock，不产生真实网络请求。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnthropicProvider, OpenAICompatibleProvider, ProviderError } from '@/lib/providers';
import { fetchModels, suggestTiers } from '@/lib/providers/models';
import { extractText } from '@/lib/providers/extract';
import { buildEndpoint } from '@/lib/providers/endpoint';
import { llmErrorFromStatus } from '@/lib/providers/errors';
import type { ProviderConfig } from '@/lib/providers/types';

function cfg(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'p1',
    name: '测试接入点',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-test',
    headers: {},
    models: {},
    timeoutMs: 5000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    dailyTokenBudget: null,
    tier: 'trusted',
    channel: 'direct',
    ...over,
  };
}

type Handler = (url: string, body: Record<string, unknown>) => Response | null;

let handlers: Handler[] = [];
let calls: Array<{ url: string; body: Record<string, unknown> }> = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sse(chunks: string[]): Response {
  const stream = new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}

beforeEach(() => {
  handlers = [];
  calls = [];
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    let body: Record<string, unknown> = {};
    if (typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    calls.push({ url, body });
    for (const h of handlers) {
      const res = h(url, body);
      if (res) return res;
    }
    return json({ error: 'no handler' }, 500);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ */

describe('端点拼接', () => {
  it('自动补 /v1，不重复补', () => {
    expect(buildEndpoint('https://a.com', '/messages')).toBe('https://a.com/v1/messages');
    expect(buildEndpoint('https://a.com/v1', '/messages')).toBe('https://a.com/v1/messages');
    expect(buildEndpoint('https://a.com/', '/models')).toBe('https://a.com/v1/models');
  });
});

describe('错误映射（单一事实源）', () => {
  it('401 鉴权、429 限流、5xx 服务端', () => {
    expect(llmErrorFromStatus(401).code).toBe('auth');
    expect(llmErrorFromStatus(403).code).toBe('permission');
    expect(llmErrorFromStatus(404).code).toBe('not_found');
    expect(llmErrorFromStatus(429).code).toBe('rate_limit');
    expect(llmErrorFromStatus(429).retryable).toBe(true);
    expect(llmErrorFromStatus(503).code).toBe('overloaded');
    expect(llmErrorFromStatus(500).code).toBe('server');
    expect(llmErrorFromStatus(400).code).toBe('bad_request');
  });

  it('从响应体里取错误信息', () => {
    const e = llmErrorFromStatus(401, { error: { message: 'invalid key' } });
    expect(e.message).toBe('invalid key');
  });
});

describe('Anthropic 适配器', () => {
  it('complete 返回文本与用量', async () => {
    handlers.push(() =>
      json({
        content: [{ type: 'text', text: '你好' }],
        usage: { input_tokens: 10, output_tokens: 3 },
      }),
    );
    const p = new AnthropicProvider(cfg());
    const r = await p.complete({
      model: 'claude-haiku-4-5',
      messages: [{ role: 'user', content: '嗨' }],
    });
    expect(r.text).toBe('你好');
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 3 });
  });

  it('工具调用成功 → level = tool', async () => {
    handlers.push(() =>
      json({
        content: [
          { type: 'tool_use', name: 'emit', input: { ok: true } },
        ],
        usage: { input_tokens: 5, output_tokens: 2 },
      }),
    );
    const p = new AnthropicProvider(cfg());
    const r = await p.parseStructured({
      model: 'm',
      instructions: '抽取',
      input: '数据',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
    });
    expect(r.level).toBe('tool');
    expect(r.value).toEqual({ ok: true });
  });

  it('不支持工具调用 → 落到提示约束 level = prompt', async () => {
    handlers.push((_url, body) => {
      if (body.tools) {
        // 服务商忽略了工具，直接回文本
        return json({ content: [{ type: 'text', text: '我不调用工具' }] });
      }
      return json({ content: [{ type: 'text', text: '{"ok":true}' }] });
    });
    const p = new AnthropicProvider(cfg());
    const r = await p.parseStructured({
      model: 'm',
      instructions: '抽取',
      input: '数据',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
    });
    expect(r.level).toBe('prompt');
    expect(r.value).toEqual({ ok: true });
  });

  it('带 markdown 围栏的响应也能解析（不算 repair）', async () => {
    handlers.push((_url, body) => {
      if (body.tools) return json({ content: [{ type: 'text', text: '不用工具' }] });
      return json({ content: [{ type: 'text', text: '```json\n{"ok":true}\n```' }] });
    });
    const p = new AnthropicProvider(cfg());
    const r = await p.parseStructured({
      model: 'm',
      instructions: '抽取',
      input: '数据',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
    });
    expect(r.level).toBe('prompt');
  });

  it('全都解析不出来 → level = review，但保留原文', async () => {
    handlers.push(() =>
      json({ content: [{ type: 'text', text: '抱歉，我无法完成' }] }),
    );
    const p = new AnthropicProvider(cfg());
    const r = await p.parseStructured({
      model: 'm',
      instructions: '抽取',
      input: '数据',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
    });
    expect(r.level).toBe('review');
    expect(r.value).toBeNull();
    expect(r.raw).toBe('抱歉，我无法完成');
    expect(r.error?.code).toBe('parse_failed');
  });

  it('鉴权失败直接抛，不继续降级', async () => {
    handlers.push(() => json({ error: { message: 'bad key' } }, 401));
    const p = new AnthropicProvider(cfg({ maxRetries: 2 }));
    await expect(
      p.parseStructured({
        model: 'm',
        instructions: 'x',
        input: 'y',
        schema: { type: 'object' },
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it('流式解析 content_block_delta', async () => {
    handlers.push(() =>
      sse([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":4}}}\n\n',
        'data: {"type":"content_block_delta","delta":{"text":"你"}}\n\n',
        'data: {"type":"content_block_delta","delta":{"text":"好"}}\n\n',
        'data: {"type":"message_delta","usage":{"output_tokens":2}}\n\n',
      ]),
    );
    const p = new AnthropicProvider(cfg());
    const deltas: string[] = [];
    const r = await p.stream(
      { model: 'm', messages: [{ role: 'user', content: '嗨' }] },
      (d) => deltas.push(d),
    );
    expect(deltas).toEqual(['你', '好']);
    expect(r.text).toBe('你好');
  });

  it('listModels 过滤空值', async () => {
    handlers.push((url) =>
      url.endsWith('/models')
        ? json({ data: [{ id: 'a' }, { id: '' }, {}] })
        : null,
    );
    const p = new AnthropicProvider(cfg());
    expect(await p.listModels()).toEqual(['a']);
  });
});

describe('OpenAI 兼容适配器', () => {
  const schema = {
    type: 'object' as const,
    properties: { ok: { type: 'boolean' as const } },
    required: ['ok'],
  };

  it('函数调用成功 → level = tool', async () => {
    handlers.push(() =>
      json({
        choices: [
          {
            message: {
              tool_calls: [{ function: { name: 'emit', arguments: '{"ok":true}' } }],
            },
          },
        ],
        usage: { prompt_tokens: 8, completion_tokens: 4 },
      }),
    );
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const r = await p.parseStructured({ model: 'm', instructions: 'x', input: 'y', schema });
    expect(r.level).toBe('tool');
    expect(r.value).toEqual({ ok: true });
    expect(r.usage).toEqual({ inputTokens: 8, outputTokens: 4 });
  });

  it('工具被拒（400）→ 走 response_format → level = json_schema', async () => {
    handlers.push((_url, body) => {
      if (body.tools) return json({ error: 'tools not supported' }, 400);
      if (body.response_format) {
        return json({ choices: [{ message: { content: '{"ok":true}' } }] });
      }
      return json({ choices: [{ message: { content: '{"ok":true}' } }] });
    });
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const r = await p.parseStructured({ model: 'm', instructions: 'x', input: 'y', schema });
    expect(r.level).toBe('json_schema');
  });

  it('json_schema 不支持时退回 json_object', async () => {
    const formats: unknown[] = [];
    handlers.push((_url, body) => {
      if (body.tools) return json({ error: 'tools not supported' }, 400);
      if (body.response_format) {
        formats.push(body.response_format);
        const type = (body.response_format as { type?: string }).type;
        if (type === 'json_schema') return json({ error: 'schema not supported' }, 400);
        return json({ choices: [{ message: { content: '{"ok":true}' } }] });
      }
      return json({ choices: [{ message: { content: '{"ok":true}' } }] });
    });
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const r = await p.parseStructured({ model: 'm', instructions: 'x', input: 'y', schema });
    expect(r.value).toEqual({ ok: true });
    expect(formats).toContainEqual({ type: 'json_object' });
  });

  it('坏 JSON 靠修补器救回 → level = repair', async () => {
    handlers.push((_url, body) => {
      if (body.tools) return json({ error: 'nope' }, 400);
      // 尾逗号 + 中文引号，前两档都解析不了
      return json({ choices: [{ message: { content: '{"ok": true,}' } }] });
    });
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const r = await p.parseStructured({ model: 'm', instructions: 'x', input: 'y', schema });
    expect(r.level).toBe('repair');
    expect(r.value).toEqual({ ok: true });
  });

  it('全都不行 → review', async () => {
    handlers.push(() => json({ choices: [{ message: { content: '不知道' } }] }));
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const r = await p.parseStructured({ model: 'm', instructions: 'x', input: 'y', schema });
    expect(r.level).toBe('review');
    expect(r.value).toBeNull();
  });

  it('429 会重试，重试成功', async () => {
    let n = 0;
    handlers.push(() => {
      n += 1;
      if (n === 1) return json({ error: 'slow down' }, 429);
      return json({ choices: [{ message: { content: '好' } }] });
    });
    const p = new OpenAICompatibleProvider(
      cfg({ protocol: 'openai', maxRetries: 1, retryBaseDelayMs: 1 }),
    );
    const r = await p.complete({ model: 'm', messages: [{ role: 'user', content: '嗨' }] });
    expect(r.text).toBe('好');
    expect(n).toBe(2);
  });

  it('401 不重试', async () => {
    let n = 0;
    handlers.push(() => {
      n += 1;
      return json({ error: 'bad' }, 401);
    });
    const p = new OpenAICompatibleProvider(
      cfg({ protocol: 'openai', maxRetries: 3, retryBaseDelayMs: 1 }),
    );
    await expect(
      p.complete({ model: 'm', messages: [{ role: 'user', content: '嗨' }] }),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(n).toBe(1);
  });

  it('流式解析 delta.content', async () => {
    handlers.push(() =>
      sse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const p = new OpenAICompatibleProvider(cfg({ protocol: 'openai' }));
    const deltas: string[] = [];
    const r = await p.stream(
      { model: 'm', messages: [{ role: 'user', content: '嗨' }] },
      (d) => deltas.push(d),
    );
    expect(deltas).toEqual(['你', '好']);
    expect(r.text).toBe('你好');
  });
});
describe('从上游获取模型列表', () => {
  const opts = {
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-test',
    protocol: 'anthropic' as const,
  };

  it('标准 {data:[{id}]} 响应', async () => {
    handlers.push((url) =>
      url.endsWith('/v1/models')
        ? json({ data: [{ id: 'claude-haiku-4-5' }, { id: 'claude-opus-5-5' }] })
        : null,
    );
    const r = await fetchModels(opts);
    expect(r.ok).toBe(true);
    expect(r.models).toEqual(['claude-haiku-4-5', 'claude-opus-5-5']);
  });

  it('兼容 {models:[{id}]} 的中转站', async () => {
    handlers.push(() => json({ models: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }] }));
    const r = await fetchModels({ ...opts, protocol: 'openai' });
    expect(r.models).toEqual(['gpt-4o-mini', 'gpt-4o']);
  });

  it('过滤空 id 与非法项', async () => {
    handlers.push(() => json({ data: [{ id: 'a' }, { id: '' }, {}, { id: 42 }] }));
    const r = await fetchModels(opts);
    expect(r.models).toEqual(['a']);
  });

  it('没填 Key 直接拒绝，不发请求', async () => {
    const before = calls.length;
    const r = await fetchModels({ ...opts, apiKey: '  ' });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('auth');
    expect(calls.length).toBe(before);
  });

  it('404 时明确告诉用户该手填', async () => {
    handlers.push(() => json({ error: 'not found' }, 404));
    const r = await fetchModels(opts);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('not_found');
  });

  it('401 归类为鉴权失败', async () => {
    handlers.push(() => json({ error: { message: 'bad key' } }, 401));
    const r = await fetchModels(opts);
    expect(r.error?.code).toBe('auth');
  });
});

describe('模型分档建议', () => {
  it('按名字猜 haiku→解析、sonnet→分析、opus→深度', () => {
    const s = suggestTiers(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5']);
    expect(s.parse).toBe('claude-haiku-4-5');
    expect(s.analyze).toBe('claude-sonnet-5-5');
    expect(s.deep).toBe('claude-opus-5-5');
  });

  it('只有一个小模型时三档都指向它', () => {
    const s = suggestTiers(['gpt-4o-mini']);
    expect(s.parse).toBe('gpt-4o-mini');
    expect(s.deep).toBe('gpt-4o-mini');
  });

  it('认不出名字也能兜底', () => {
    const s = suggestTiers(['model-a', 'model-b', 'model-c']);
    expect(s.parse).toBe('model-a');
    expect(s.deep).toBe('model-c');
  });

  it('空列表返回空建议', () => {
    expect(suggestTiers([])).toEqual({});
  });
});

describe('响应文本抽取（兼容中转站与推理模型）', () => {
  it('OpenAI 标准：content 是字符串', () => {
    const r = extractText('openai', { choices: [{ message: { content: '你好' } }] });
    expect(r.text).toBe('你好');
  });

  it('OpenAI 变体：content 是分段数组', () => {
    const r = extractText('openai', {
      choices: [{ message: { content: [{ type: 'text', text: '你' }, { type: 'text', text: '好' }] } }],
    });
    expect(r.text).toBe('你好');
  });

  it('推理模型：正文为空但 reasoning_content 有内容', () => {
    const r = extractText('openai', {
      choices: [{ message: { content: '', reasoning_content: '先想一下…' }, finish_reason: 'stop' }],
    });
    expect(r.text).toBe('');
    expect(r.reasoning).toBe('先想一下…');
  });

  it('老 completions 形状：choices[0].text', () => {
    const r = extractText('openai', { choices: [{ text: '老格式' }] });
    expect(r.text).toBe('老格式');
  });

  it('带出 finish_reason 供排查', () => {
    const r = extractText('openai', {
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
    });
    expect(r.finishReason).toBe('length');
  });

  it('Anthropic：content 块拼接', () => {
    const r = extractText('anthropic', {
      content: [{ type: 'text', text: '你' }, { type: 'text', text: '好' }],
      stop_reason: 'end_turn',
    });
    expect(r.text).toBe('你好');
    expect(r.finishReason).toBe('end_turn');
  });

  it('Anthropic：只有 thinking 块时 reason 有值、正文为空', () => {
    const r = extractText('anthropic', {
      content: [{ type: 'thinking', thinking: '推理中' }],
    });
    expect(r.text).toBe('');
    expect(r.reasoning).toBe('推理中');
  });

  it('空响应不抛错', () => {
    expect(extractText('openai', {}).text).toBe('');
    expect(extractText('anthropic', null).text).toBe('');
  });
});
