/**
 * 拉模型列表：鉴权方式要跟着走，失败要分清「地址不通」和「不让跨域」。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchModels } from '@/lib/providers/models';

interface Call {
  url: string;
  headers: Record<string, string>;
  noCors: boolean;
}

/** 装一个假 fetch：普通请求按给定结果，no-cors 探针按 reachable 返回 */
function stubFetch(opts: {
  calls: Call[];
  normal: () => Response | Promise<Response>;
  reachable: boolean;
}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      const noCors = init?.mode === 'no-cors';
      opts.calls.push({ url, headers: h, noCors });
      if (noCors) {
        if (!opts.reachable) throw new TypeError('Failed to fetch');
        return new Response(null, { status: 200 });
      }
      return opts.normal();
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('拉模型列表', () => {
  it('Anthropic 协议按选中的鉴权方式发', async () => {
    const calls: Call[] = [];
    stubFetch({
      calls,
      reachable: true,
      normal: () => new Response(JSON.stringify({ data: [{ id: 'm-1' }] }), { status: 200 }),
    });

    const res = await fetchModels({
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-relay',
      protocol: 'anthropic',
      authStyle: 'bearer',
    });

    expect(res.ok).toBe(true);
    expect(res.models).toEqual(['m-1']);
    expect(calls[0].url).toBe('https://relay.example.com/v1/models');
    expect(calls[0].headers['authorization']).toBe('Bearer sk-relay');
    expect(calls[0].headers['x-api-key']).toBeUndefined();
  });

  it('自定义请求头也带上', async () => {
    const calls: Call[] = [];
    stubFetch({
      calls,
      reachable: true,
      normal: () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    });

    await fetchModels({
      baseUrl: 'https://relay.example.com',
      apiKey: 'k',
      protocol: 'openai',
      extraHeaders: { 'X-Title': 'growth-app' },
    });

    expect(calls[0].headers['X-Title']).toBe('growth-app');
  });

  it('地址通但不让跨域 —— 说清楚是 CORS，而不是「地址写错了」', async () => {
    const calls: Call[] = [];
    stubFetch({
      calls,
      reachable: true,
      normal: () => {
        throw new TypeError('Failed to fetch');
      },
    });

    const res = await fetchModels({
      baseUrl: 'https://relay.example.com',
      apiKey: 'k',
      protocol: 'openai',
    });

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('cors');
    expect(res.error?.message).toContain('不允许浏览器跨域');
    // 探针用的是 no-cors
    expect(calls.some((c) => c.noCors)).toBe(true);
  });

  it('地址根本不通 —— 说成网络问题', async () => {
    const calls: Call[] = [];
    stubFetch({
      calls,
      reachable: false,
      normal: () => {
        throw new TypeError('Failed to fetch');
      },
    });

    const res = await fetchModels({
      baseUrl: 'https://typo.example.com',
      apiKey: 'k',
      protocol: 'openai',
    });

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('network');
    expect(res.error?.message).toContain('连不上');
  });

  it('401 不会被当成跨域', async () => {
    const calls: Call[] = [];
    stubFetch({
      calls,
      reachable: true,
      normal: () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }),
    });

    const res = await fetchModels({
      baseUrl: 'https://relay.example.com',
      apiKey: 'k',
      protocol: 'anthropic',
    });

    expect(res.error?.code).toBe('auth');
    // 没有触发探针
    expect(calls.some((c) => c.noCors)).toBe(false);
  });
});
