/**
 * 中转站相关的入参：鉴权方式、自定义请求头。
 */

import { describe, expect, it } from 'vitest';

import { authHeaders, formatHeaderLines, parseHeaderLines } from '@/lib/providers/http';
import { buildEndpoint } from '@/lib/providers/endpoint';

describe('鉴权头', () => {
  it('Anthropic 官方默认走 x-api-key', () => {
    const h = authHeaders('anthropic', 'sk-ant-1');
    expect(h['x-api-key']).toBe('sk-ant-1');
    expect(h['authorization']).toBeUndefined();
    expect(h['anthropic-version']).toBe('2023-06-01');
  });

  it('Anthropic 中转站可以改用 Bearer', () => {
    const h = authHeaders('anthropic', 'sk-relay', undefined, 'bearer');
    expect(h['authorization']).toBe('Bearer sk-relay');
    expect(h['x-api-key']).toBeUndefined();
    // 版本头仍然带上，Anthropic 兼容层一般要
    expect(h['anthropic-version']).toBe('2023-06-01');
  });

  it('OpenAI 兼容一律 Bearer', () => {
    expect(authHeaders('openai', 'sk-1')['authorization']).toBe('Bearer sk-1');
    // authStyle 对 OpenAI 无效
    expect(authHeaders('openai', 'sk-1', undefined, 'x-api-key')['authorization']).toBe(
      'Bearer sk-1',
    );
  });

  it('自定义头会带上，且能覆盖 authorization', () => {
    const h = authHeaders('openai', 'sk-1', { 'x-title': '我的记录', authorization: 'Bearer 别的' });
    expect(h['x-title']).toBe('我的记录');
    expect(h['authorization']).toBe('Bearer 别的');
  });
});

describe('自定义请求头文本', () => {
  it('每行一个「名字: 值」', () => {
    expect(parseHeaderLines('X-Title: 我的记录\nHTTP-Referer: https://a.com')).toEqual({
      'X-Title': '我的记录',
      'HTTP-Referer': 'https://a.com',
    });
  });

  it('忽略空行、注释和写错的行', () => {
    const text = '# 注释\n\n没有冒号\n: 空名字\nX-A: 1\n   \nX-B:2';
    expect(parseHeaderLines(text)).toEqual({ 'X-A': '1', 'X-B': '2' });
  });

  it('值里可以有冒号', () => {
    expect(parseHeaderLines('X-Url: https://a.com:8443/x')).toEqual({
      'X-Url': 'https://a.com:8443/x',
    });
  });

  it('写出去再读回来是同一份', () => {
    const headers = { 'X-Title': '我的记录', 'X-Group': 'vip' };
    expect(parseHeaderLines(formatHeaderLines(headers))).toEqual(headers);
  });
});

describe('中转站地址', () => {
  it('自动补 /v1，已经有的不重复补', () => {
    expect(buildEndpoint('https://relay.com', '/chat/completions')).toBe(
      'https://relay.com/v1/chat/completions',
    );
    expect(buildEndpoint('https://relay.com/v1', '/chat/completions')).toBe(
      'https://relay.com/v1/chat/completions',
    );
    expect(buildEndpoint('https://relay.com/v1/', '/messages')).toBe(
      'https://relay.com/v1/messages',
    );
  });

  it('保留路径前缀', () => {
    expect(buildEndpoint('https://relay.com/openai/v1', '/chat/completions')).toBe(
      'https://relay.com/openai/v1/chat/completions',
    );
  });
});
