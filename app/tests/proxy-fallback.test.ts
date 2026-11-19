import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';

import { fetchWithFallback } from '@/lib/providers/http';
import { POST } from '@/app/api/llm/proxy/route';

const oldWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  vi.unstubAllGlobals();
  if (oldWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else (globalThis as { window?: unknown }).window = oldWindow;
});

describe('浏览器直连失败后的服务端回退', () => {
  it('把同一个地址、鉴权方式与自定义头转发给 /api/llm/proxy', async () => {
    (globalThis as { window?: unknown }).window = {};
    const calls: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body as string | undefined });
        if (calls.length === 1) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }),
    );

    const res = await fetchWithFallback(
      'https://relay.example.com/v1/models',
      { method: 'GET', headers: { authorization: 'Bearer sk' } },
      {
        protocol: 'openai',
        apiKey: 'sk',
        authStyle: 'bearer',
        extraHeaders: { 'X-Title': 'growth-app' },
      },
    );

    expect(res.status).toBe(200);
    expect(calls[1].url).toBe('/api/llm/proxy');
    const body = JSON.parse(calls[1].body!);
    expect(body).toMatchObject({
      url: 'https://relay.example.com/v1/models',
      protocol: 'openai',
      apiKey: 'sk',
      authStyle: 'bearer',
      headers: { 'X-Title': 'growth-app' },
    });
  });

  it('静态导出没有转发接口时保留原始错误', async () => {
    (globalThis as { window?: unknown }).window = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/llm/proxy') {
          return new Response('<html>404</html>', {
            status: 404,
            headers: { 'content-type': 'text/html' },
          });
        }
        throw new TypeError('Failed to fetch');
      }),
    );

    await expect(
      fetchWithFallback('https://relay.example.com/v1/models', { method: 'GET' }, {
        protocol: 'openai',
        apiKey: 'sk',
      }),
    ).rejects.toThrow('Failed to fetch');
  });
});

describe('转发接口的目标校验', () => {
  it('拒绝内网地址，避免变成开放代理', async () => {
    const res = await POST(
      new Request('http://localhost:3000/api/llm/proxy', {
        method: 'POST',
        body: JSON.stringify({
          url: 'http://127.0.0.1:8080/v1/models',
          method: 'GET',
          protocol: 'openai',
          apiKey: 'sk',
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('内网');
  });

  it('拒绝非 http(s) 地址', async () => {
    const res = await POST(
      new Request('http://localhost:3000/api/llm/proxy', {
        method: 'POST',
        body: JSON.stringify({
          url: 'file:///etc/passwd',
          method: 'GET',
          protocol: 'openai',
          apiKey: 'sk',
        }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe('转发接口的真实转发', () => {
  it('把请求发到目标服务并保留鉴权头和上游响应', async () => {
    const previous = process.env.ALLOW_PRIVATE_LLM_PROXY;
    process.env.ALLOW_PRIVATE_LLM_PROXY = '1';
    let received: { authorization?: string; title?: string } = {};
    const server = createServer((req, res) => {
      received = {
        authorization: req.headers.authorization,
        title: req.headers['x-title'] as string | undefined,
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const res = await POST(
        new Request('http://localhost:3000/api/llm/proxy', {
          method: 'POST',
          body: JSON.stringify({
            url: `http://127.0.0.1:${port}/v1/models`,
            method: 'GET',
            protocol: 'openai',
            apiKey: 'sk-test',
            authStyle: 'bearer',
            headers: { 'X-Title': 'growth-app' },
          }),
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ data: [{ id: 'mock-model' }] });
      expect(received.authorization).toBe('Bearer sk-test');
      expect(received.title).toBe('growth-app');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previous === undefined) delete process.env.ALLOW_PRIVATE_LLM_PROXY;
      else process.env.ALLOW_PRIVATE_LLM_PROXY = previous;
    }
  });
});
