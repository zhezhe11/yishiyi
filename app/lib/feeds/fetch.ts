/**
 * 取 feed —— 浏览器的跨域限制让大部分 RSS 直接 fetch 不了（对方不发 CORS 头）。
 *
 * 所以有几条取数通道，逐个试；成功了就记住是哪条（存进 feed.via），
 * 下次直接用那条。
 *
 * 说清楚：公共通道意味着 feed 地址会经过第三方服务。只放公开的订阅源，
 * 别把自己的私有地址塞进来。
 */

import { parseFeedJson, parseFeedXml, type RawItem } from './parse';

export type Via = 'direct' | 'rss2json' | 'allorigins';

export interface Strategy {
  id: Via;
  label: string;
  /** 这条通道要不要第三方中转 */
  thirdParty: boolean;
  build: (url: string) => string;
  parse: 'xml' | 'json';
}

export const STRATEGIES: Strategy[] = [
  {
    id: 'direct',
    label: '直连',
    thirdParty: false,
    build: (u) => u,
    parse: 'xml',
  },
  {
    id: 'rss2json',
    label: '公共转码',
    thirdParty: true,
    build: (u) => `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(u)}`,
    parse: 'json',
  },
  {
    id: 'allorigins',
    label: '公共代理',
    thirdParty: true,
    build: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    parse: 'xml',
  },
];

export interface FetchResult {
  items: RawItem[];
  /** 实际走通的通道 */
  via: Via;
}

export async function fetchFeed(
  url: string,
  prefer?: Via | null,
  timeoutMs = 20_000,
): Promise<FetchResult> {
  const order = prefer
    ? [STRATEGIES.find((s) => s.id === prefer), ...STRATEGIES.filter((s) => s.id !== prefer)]
    : STRATEGIES;

  let lastError = '未知错误';

  for (const s of order) {
    if (!s) continue;
    try {
      const text = await fetchText(s.build(url), timeoutMs);
      const items =
        s.parse === 'json' ? parseFeedJson(safeJson(text)) : parseFeedXml(text);
      if (items.length === 0) {
        lastError = '没解析出条目 —— 这个地址可能不是 RSS';
        continue;
      }
      return { items, via: s.id };
    } catch (err) {
      lastError = errText(err);
    }
  }

  throw new Error(`取不到内容：${lastError}`);
}

/* ------------------------------------------------------------------ */

async function fetchText(url: string, timeoutMs: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: 'application/rss+xml, application/xml, application/json, text/xml, */*' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errText(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '超时';
    return err.message;
  }
  return String(err);
}
