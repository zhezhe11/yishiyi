#!/usr/bin/env node
/**
 * 拉取日报的内容。
 *
 * **自包含** —— 不 import 应用里的代码，这样整个 skill 目录拷到哪台机器、
 * 哪个项目都能跑。解析逻辑与 `app/lib/feeds/parse.ts` 保持同步；
 * 两边跑同一份样例、由测试盯着（`tests/skill-parser.test.ts`）。
 *
 * 用法：
 *   node .claude/skills/daily-digest/scripts/fetch.mjs              # 文字摘要
 *   node .claude/skills/daily-digest/scripts/fetch.mjs --json       # JSON
 *   node .claude/skills/daily-digest/scripts/fetch.mjs --since 7d   # 只要近 7 天的
 */

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = process.env.DIGEST_CONFIG ?? join(HERE, '..', 'interests.json');
const OUT_DIR = process.env.DIGEST_OUT ?? join(HERE, '..', '..', '..', '日报');
const DAY = 86_400_000;

/* ── 取数通道 ───────────────────────────────────────────────────── */

const STRATEGIES = [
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

/* ── 解析（与 app/lib/feeds/parse.ts 保持同步） ──────────────────── */

function blocksOf(xml, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, 'gi');
  return xml.match(re) ?? [];
}

function tagText(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = block.match(re);
  if (!m) return null;
  const v = decodeEntities(stripCdata(m[1])).trim();
  return v || null;
}

function attrOf(block, name, attr) {
  const re = new RegExp(`<${name}\\b[^>]*\\b${attr}\\s*=\\s*["']([^"']+)["']`, 'i');
  const m = block.match(re);
  if (!m) return null;
  const v = decodeEntities(m[1]).trim();
  return v || null;
}

function stripCdata(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function stripHtml(s) {
  return decodeEntities(s.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#x27': "'",
  '#x2F': '/',
};

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
    const key = code.toLowerCase();
    if (ENTITIES[key] !== undefined) return ENTITIES[key];
    if (key.startsWith('#x')) {
      const n = parseInt(key.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    if (key.startsWith('#')) {
      const n = parseInt(key.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return m;
  });
}

function parseDate(s) {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function pickString(o, keys) {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (Array.isArray(v)) {
      for (const one of v) {
        const s = pickString(one, ['$t', 'value', 'href']);
        if (s) return s;
      }
      continue;
    }
    if (v && typeof v === 'object') {
      for (const inner of ['$t', 'value', 'href']) {
        const s = v[inner];
        if (typeof s === 'string' && s.trim()) return s;
      }
    }
  }
  return null;
}

/** RSS（<item>）与 Atom（<entry>）都要认 */
export function parseFeedXml(xml) {
  const blocks = [...blocksOf(xml, 'item'), ...blocksOf(xml, 'entry')];
  const out = [];

  for (const b of blocks) {
    const title = tagText(b, 'title');
    if (!title) continue;

    const link = tagText(b, 'link') ?? attrOf(b, 'link', 'href') ?? '';
    const guid = tagText(b, 'guid') ?? tagText(b, 'id') ?? link;
    const summary =
      tagText(b, 'description') ??
      tagText(b, 'summary') ??
      tagText(b, 'content') ??
      tagText(b, 'encoded') ??
      '';
    const author =
      tagText(b, 'author') ?? tagText(b, 'creator') ?? tagText(b, 'dc:creator') ?? null;
    const publishedAt = parseDate(
      tagText(b, 'pubDate') ??
        tagText(b, 'published') ??
        tagText(b, 'updated') ??
        tagText(b, 'date'),
    );

    out.push({
      title: stripHtml(title),
      link: link.trim(),
      guid: guid.trim(),
      summary: stripHtml(summary),
      author: author ? stripHtml(author) : null,
      publishedAt,
    });
  }

  return out;
}

/** 转码服务返回的 JSON（rss2json / Google feed 两种形状） */
export function parseFeedJson(json) {
  if (!json || typeof json !== 'object') return [];
  const root = json;

  const raw =
    root.items ??
    root.entries ??
    root.feed?.entry ??
    [];

  const out = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const o = it;
    const title = pickString(o, ['title', 'name']);
    if (!title) continue;
    const link = pickString(o, ['link', 'url', 'guid']);
    const summary = pickString(o, ['description', 'summary', 'snippet', 'content']);
    const author = pickString(o, ['author', 'creator', 'dc:creator']);
    const date = pickString(o, ['pubDate', 'published', 'updated', 'date', 'isoDate']);

    out.push({
      title: stripHtml(title),
      link: link ?? '',
      guid: pickString(o, ['guid', 'id']) ?? link ?? title,
      summary: summary ? stripHtml(summary) : '',
      author: author ?? null,
      publishedAt: parseDate(date),
    });
  }

  return out;
}

/* ── 主流程 ─────────────────────────────────────────────────────── */

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        accept: 'application/rss+xml, application/xml, application/json, text/xml, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFeed(url, prefer, timeoutMs = 20000) {
  const order = prefer
    ? [
        STRATEGIES.find((s) => s.id === prefer),
        ...STRATEGIES.filter((s) => s.id !== prefer),
      ]
    : STRATEGIES;

  let last = '未知错误';
  for (const s of order) {
    if (!s) continue;
    try {
      const text = await fetchText(s.build(url), timeoutMs);
      const items =
        s.parse === 'json' ? parseFeedJson(safeJson(text)) : parseFeedXml(text);
      if (items.length === 0) {
        last = '没解析出条目 —— 这个地址可能不是 RSS';
        continue;
      }
      return { items, via: s.id };
    } catch (err) {
      last = errText(err);
    }
  }
  throw new Error(`取不到内容：${last}`);
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errText(err) {
  if (err instanceof Error) {
    return err.name === 'AbortError' ? '超时' : err.message;
  }
  return String(err);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 40);
  }
}

/**
 * 已经推过的条目 —— 从往日的日报里捞链接。
 *
 * 不另存一份状态：日报本身就是账本。少写一个文件，就少一处会忘更新的地方。
 */
async function seenLinks() {
  const seen = new Set();
  let files = [];
  try {
    files = await readdir(resolve(OUT_DIR));
  } catch {
    return seen; // 还没有日报目录
  }
  for (const f of files) {
    if (!f.endsWith('.md')) continue;
    try {
      const text = await readFile(join(resolve(OUT_DIR), f), 'utf8');
      for (const m of text.matchAll(/https?:\/\/[^\s)>\]]+/g)) seen.add(m[0].replace(/[.,;]$/, ''));
    } catch {
      /* 读不了就跳过 */
    }
  }
  return seen;
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const includeAll = args.includes('--all');
  const sinceIdx = args.indexOf('--since');
  const sinceDays = sinceIdx >= 0 ? Number(args[sinceIdx + 1] ?? '7') : null;
  const since = sinceDays ? Date.now() - sinceDays * DAY : null;

  let config;
  try {
    config = JSON.parse(await readFile(resolve(CONFIG), 'utf8'));
  } catch (err) {
    console.error(`读不到配置 ${CONFIG}：${errText(err)}`);
    console.error('配置长这样：{"interests":[{"name":"Rust","keywords":[],"feeds":[{"title":"…","url":"…"}]}]}');
    process.exit(1);
  }

  const interests = config.interests ?? [];
  const seen = includeAll ? new Set() : await seenLinks();
  const out = [];
  const errors = [];

  for (const it of interests) {
    const items = [];
    const seenHere = new Set();

    for (const feed of it.feeds ?? []) {
      try {
        const res = await fetchFeed(feed.url, feed.via ?? null);
        for (const raw of res.items) {
          const guid = raw.guid || raw.link || raw.title;
          if (!guid || seenHere.has(guid)) continue;
          // 往日报里推过的就不再推 —— 否则同一个源天天重复出现
          if (raw.link && seen.has(raw.link)) continue;
          if (since && raw.publishedAt && raw.publishedAt < since) continue;
          seenHere.add(guid);
          items.push({
            ...raw,
            source: feed.title ?? hostOf(feed.url),
            sourceHost: hostOf(feed.url),
            via: res.via,
            // 证据齐：订阅源抓来的，带作者与抓取时间
            evidence: 'feed',
          });
        }
      } catch (err) {
        errors.push({ source: feed.title ?? hostOf(feed.url), error: errText(err) });
      }
    }

    items.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
    out.push({
      name: it.name,
      keywords: it.keywords ?? [],
      dot: it.dot ?? null,
      items,
    });
  }

  const result = {
    fetchedAt: new Date().toISOString(),
    configPath: resolve(CONFIG),
    interests: out,
    errors,
  };

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const total = out.reduce((n, i) => n + i.items.length, 0);
  console.log(`拉取完成：${total} 条，来自 ${interests.length} 个领域`);
  for (const it of out) {
    console.log(`\n【${it.name}】${it.items.length} 条`);
    for (const item of it.items.slice(0, 8)) {
      console.log(
        `  · ${item.title}\n    ${item.sourceHost} · ${fmtWhen(item.publishedAt)} · ${item.link}`,
      );
    }
  }
  if (errors.length > 0) {
    console.log('\n取不到的源：');
    for (const e of errors) console.log(`  · ${e.source}：${e.error}`);
  }
}

function fmtWhen(t) {
  if (!t) return '时间未知';
  const diff = Date.now() - t;
  if (diff < 3600000) return `${Math.max(1, Math.round(diff / 60000))} 分钟前`;
  if (diff < DAY) return `${Math.round(diff / 3600000)} 小时前`;
  if (diff < 7 * DAY) return `${Math.round(diff / DAY)} 天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// 只在被直接调用时跑；被测试 import 时不跑
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(errText(err));
    process.exit(1);
  });
}
