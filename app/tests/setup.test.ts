/**
 * 配置向导探测逻辑测试（T23）。
 *
 * fetch 被 mock，因此不产生任何真实网络请求。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildCandidates,
  buildEndpoint,
  classifyStatus,
  classifyThrown,
  discoverProvider,
  extractJson,
  groupCauses,
  pickProbeModel,
  type ProbeFailure,
} from '@/lib/setup';
import { CAPABILITY_HINTS, TERMS } from '@/lib/terms';

/* ------------------------------------------------------------------ */
/* fetch mock                                                           */
/* ------------------------------------------------------------------ */

/** 返回 null 表示"这条不处理，交给下一个 handler" */
type Handler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response> | null;

let handlers: Handler[] = [];
let calls: Array<{ url: string; method: string; body?: unknown }> = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stream(): Response {
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('data: {"type":"content_block_delta"}\n\n'));
      c.close();
    },
  });
  return new Response(body, { status: 200 });
}

beforeEach(() => {
  calls = [];
  handlers = [];
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    let parsed: unknown;
    if (typeof init.body === 'string') {
      try {
        parsed = JSON.parse(init.body);
      } catch {
        parsed = init.body;
      }
    }
    calls.push({ url, method: init.method ?? 'GET', body: parsed });
    for (const h of handlers) {
      const res = await h(url, init);
      if (res) return res;
    }
    return json({ error: 'no handler' }, 500);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 模拟一个"一切正常"的 Anthropic 服务商 */
function happyAnthropic(overrides: Partial<Record<string, Handler>> = {}) {
  handlers.push((url, init) => {
    if (url.endsWith('/models')) {
      return json({ data: [{ id: 'claude-haiku-4-5' }, { id: 'claude-opus-5-5' }] });
    }
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (body.stream) return stream();
    if (body.tools) {
      return json({ content: [{ type: 'tool_use', name: 'probe_tool', input: { ok: true } }] });
    }
    return json({ content: [{ type: 'text', text: '{"ok":true}' }] });
  });
  for (const [suffix, handler] of Object.entries(overrides)) {
    if (!handler) continue;
    handlers.push((url, init) => (url.endsWith(suffix) ? handler(url, init) : null));
  }
}

/* ------------------------------------------------------------------ */

describe('候选序列（§14.3）', () => {
  it('auto 且无自定义地址：官方优先，anthropic 在前', () => {
    const c = buildCandidates({ protocol: 'auto' });
    expect(c.map((x) => `${x.protocol}@${x.baseUrl}`)).toEqual([
      'anthropic@https://api.anthropic.com',
      'openai@https://api.openai.com',
    ]);
  });

  it('auto 且有自定义地址：自定义优先（用户主动填了地址）', () => {
    const c = buildCandidates({ protocol: 'auto', customBaseUrl: 'https://relay.example.com' });
    expect(c[0].baseUrl).toBe('https://relay.example.com');
    expect(c[0].protocol).toBe('anthropic');
    expect(c[1].protocol).toBe('openai');
    expect(c.map((x) => x.source)).toEqual(['custom', 'custom', 'official', 'official']);
  });

  it('指定协议时只试该协议', () => {
    const c = buildCandidates({ protocol: 'openai' });
    expect(c).toHaveLength(1);
    expect(c[0].protocol).toBe('openai');
  });

  it('指定协议 + 自定义地址：自定义在前', () => {
    const c = buildCandidates({ protocol: 'openai', customBaseUrl: 'https://relay.example.com/' });
    expect(c[0].baseUrl).toBe('https://relay.example.com');
    expect(c[0].protocol).toBe('openai');
  });
});

describe('端点拼接（§5.2）', () => {
  it('自动补 /v1', () => {
    expect(buildEndpoint('https://api.anthropic.com', '/models')).toBe(
      'https://api.anthropic.com/v1/models',
    );
  });

  it('去掉尾部斜杠', () => {
    expect(buildEndpoint('https://api.anthropic.com/', '/models')).toBe(
      'https://api.anthropic.com/v1/models',
    );
  });

  it('base 已含 /v1 时不重复添加', () => {
    expect(buildEndpoint('https://relay.example.com/v1', '/messages')).toBe(
      'https://relay.example.com/v1/messages',
    );
  });

  it('保留路径前缀', () => {
    expect(buildEndpoint('https://relay.example.com/claude', '/messages')).toBe(
      'https://relay.example.com/claude/v1/messages',
    );
  });
});

describe('错误分类（§14.6）', () => {
  it('401 → 鉴权失败，且原因指向 Key', () => {
    const f = classifyStatus(401);
    expect(f.kind).toBe('auth');
    expect(f.title).toBe('鉴权失败');
    expect(f.causes.join()).toContain('API Key');
    expect(f.retryable).toBe(false);
  });

  it('404 → 地址问题', () => {
    const f = classifyStatus(404);
    expect(f.kind).toBe('not_found');
    expect(f.causes.join()).toContain('Base URL');
  });

  it('429 → 限流，可重试', () => {
    const f = classifyStatus(429);
    expect(f.kind).toBe('rate_limit');
    expect(f.retryable).toBe(true);
  });

  it('5xx → 服务端错误，可重试', () => {
    expect(classifyStatus(500).kind).toBe('server');
    expect(classifyStatus(529).kind).toBe('overloaded');
    expect(classifyStatus(503).retryable).toBe(true);
  });

  it('AbortError → 超时', () => {
    const e = new Error('The operation was aborted');
    e.name = 'AbortError';
    expect(classifyThrown(e).kind).toBe('timeout');
  });

  it('Node 里的 fetch 失败 → 网络不可达', () => {
    const e = new TypeError('fetch failed');
    expect(classifyThrown(e).kind).toBe('network');
  });

  it('浏览器里的 fetch 失败 → 归为 cors，但不说死是跨域', () => {
    vi.stubGlobal('window', { document: {} });
    const f = classifyThrown(new TypeError('Failed to fetch'));
    expect(f.kind).toBe('cors');
    // 浏览器只给一个 TypeError，跨域 / 端口被禁 / 对方没跑都长这样 ——
    // 文案要把几种可能都列出来，不能断言成跨域，也不能指向还没做的服务器转发
    expect(f.title).not.toContain('跨域');
    expect(f.causes.join()).toContain('CORS');
    expect(f.causes.join()).not.toContain(TERMS.channel.proxy);
  });

  it('证书错误单独归类', () => {
    expect(classifyThrown(new Error('unable to verify SSL certificate')).kind).toBe('tls');
  });
});

describe('可能原因分组（§14.6：Key 问题与网络问题分开列）', () => {
  it('分成三组', () => {
    const failures: ProbeFailure[] = [
      { ...classifyStatus(401) },
      { ...classifyThrown(new TypeError('fetch failed')) },
    ];
    const g = groupCauses(failures);
    expect(g.key.join()).toContain('API Key');
    expect(g.network.join()).toContain('无法访问');
    expect(g.key.length).toBeGreaterThan(0);
    expect(g.network.length).toBeGreaterThan(0);
  });
});

describe('JSON 抽取', () => {
  it('裸 JSON', () => {
    expect(extractJson('{"ok":true}')).toEqual({ ok: true });
  });

  it('带 markdown 围栏', () => {
    expect(extractJson('```json\n{"ok":true}\n```')).toEqual({ ok: true });
  });

  it('前后有其他文字', () => {
    expect(extractJson('好的，结果是 {"ok":true} 希望有用')).toEqual({ ok: true });
  });

  it('不是 JSON 时返回 undefined', () => {
    expect(extractJson('完全不是 JSON')).toBeUndefined();
  });
});

describe('探测模型挑选', () => {
  it('过滤掉向量与语音模型', () => {
    expect(pickProbeModel(['text-embedding-3-small', 'claude-haiku-4-5'])).toBe(
      'claude-haiku-4-5',
    );
  });

  it('指定模型时优先用指定的', () => {
    expect(pickProbeModel(['a', 'b'], 'my-model')).toBe('my-model');
  });
});

describe('探测流程（§14.4–§14.6）', () => {
  it('第一个候选通过就采用', async () => {
    happyAnthropic();
    const r = await discoverProvider({ apiKey: 'k', protocol: 'auto' });
    expect(r.ok).toBe(true);
    expect(r.chosen).toEqual({
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    expect(r.attempts).toHaveLength(1);
    expect(r.attempts[0].ok).toBe(true);
  });

  it('能力徽章如实反映', async () => {
    happyAnthropic();
    const r = await discoverProvider({ apiKey: 'k', protocol: 'auto' });
    expect(r.capabilities.connect).toBe(true);
    expect(r.capabilities.listModels).toBe(true);
    expect(r.capabilities.json).toBe(true);
    expect(r.capabilities.tool).toBe(true);
    expect(r.capabilities.stream).toBe(true);
    expect(r.models).toContain('claude-haiku-4-5');
  });

  it('不支持工具调用时，该项为 false 且不影响连通', async () => {
    happyAnthropic();
    // 覆盖工具调用那次请求：返回纯文本
    handlers.unshift((url, init) => {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (body.tools) return json({ content: [{ type: 'text', text: '抱歉' }] });
      return null;
    });
    const r = await discoverProvider({ apiKey: 'k', protocol: 'auto' });
    expect(r.ok).toBe(true);
    expect(r.capabilities.tool).toBe(false);
    expect(r.capabilities.json).toBe(true);
  });

  it('第一个候选鉴权失败 → 试下一个候选', async () => {
    handlers.push((url) => {
      if (url.includes('api.anthropic.com')) return json({ error: 'invalid' }, 401);
      return null;
    });
    handlers.push((url, init) => {
      if (!url.includes('api.openai.com')) return null;
      if (url.endsWith('/models')) return json({ data: [{ id: 'gpt-4o-mini' }] });
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (body.stream) return stream();
      if (body.tools) {
        return json({
          choices: [{ message: { tool_calls: [{ function: { name: 'probe_tool' } }] } }],
        });
      }
      return json({ choices: [{ message: { content: '{"ok":true}' } }] });
    });

    const r = await discoverProvider({ apiKey: 'k', protocol: 'auto' });
    expect(r.ok).toBe(true);
    expect(r.chosen?.protocol).toBe('openai');
    expect(r.attempts).toHaveLength(2);
    expect(r.attempts[0].ok).toBe(false);
    expect(r.attempts[0].failure?.kind).toBe('auth');
  });

  it('全部失败时给出主要失败原因与分组后的可能原因', async () => {
    handlers.push(() => json({ error: 'nope' }, 401));
    const r = await discoverProvider({ apiKey: 'bad', protocol: 'auto' });
    expect(r.ok).toBe(false);
    expect(r.attempts.length).toBeGreaterThanOrEqual(1);
    expect(r.primaryFailure).toBeDefined();
    expect(r.primaryFailure?.kind).toBe('auth');
  });

  it('同一地址因网络问题失败后不再重试该地址', async () => {
    handlers.push(() => {
      throw new TypeError('fetch failed');
    });
    const r = await discoverProvider({
      apiKey: 'k',
      protocol: 'auto',
      customBaseUrl: 'https://relay.example.com',
    });
    // 同一地址因网络失败后，换协议也不该再试（换协议没用）
    const customAttempts = r.attempts.filter((a) => a.source === 'custom');
    expect(customAttempts).toHaveLength(1);
  });

  it('探测轨迹按尝试顺序记录（UI 逐条显示，§14.4）', async () => {
    happyAnthropic();
    const r = await discoverProvider({ apiKey: 'k', protocol: 'auto' });
    expect(r.attempts[0].label).toBe('Anthropic 官方');
    expect(r.attempts[0].ms).toBeGreaterThanOrEqual(0);
  });
});

describe('术语表（§11.4）', () => {
  it('L0 界面不出现内部术语', () => {
    expect(TERMS.trust.trusted).toBe('我信这个服务商');
    expect(TERMS.trust.semi).toBe('不确定');
    expect(TERMS.channel.direct).toContain('直连');
    expect(TERMS.degrade.json_schema).toBe('普通模式');
  });

  it('每项能力都有"缺了会怎样"的说明', () => {
    for (const key of ['connect', 'json', 'tool', 'stream', 'listModels'] as const) {
      expect(CAPABILITY_HINTS[key].missing.length).toBeGreaterThan(0);
    }
  });
});
