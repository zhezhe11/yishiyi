/**
 * Feed 解析 —— RSS 2.0 与 Atom 都要认。
 *
 * **不用 DOMParser**：那玩意儿只有浏览器有，测试就跑不了。这里手写一小套
 * 正则解析 —— feed 的结构本来就规整（item/entry 里几个固定标签），
 * 为这点事拖一个 XML 库不值得。
 */

export interface RawItem {
  title: string;
  link: string;
  /** 源自己的唯一标识，用来去重 */
  guid: string;
  summary: string;
  author: string | null;
  publishedAt: number | null;
}

/* ------------------------------------------------------------------ */

/** 解析 RSS（<item>）或 Atom（<entry>） */
export function parseFeedXml(xml: string): RawItem[] {
  const blocks = [
    ...blocksOf(xml, 'item'),
    ...blocksOf(xml, 'entry'),
  ];

  const out: RawItem[] = [];
  for (const b of blocks) {
    const title = tagText(b, 'title');
    if (!title) continue;

    // RSS 的 link 是文本，Atom 的 link 是 href 属性
    const link = tagText(b, 'link') ?? attrOf(b, 'link', 'href') ?? '';
    const guid =
      tagText(b, 'guid') ??
      tagText(b, 'id') ??
      link ??
      '';
    const summary =
      tagText(b, 'description') ??
      tagText(b, 'summary') ??
      tagText(b, 'content') ??
      tagText(b, 'encoded') ??
      '';
    const author =
      tagText(b, 'author') ??
      tagText(b, 'creator') ??
      tagText(b, 'dc:creator') ??
      null;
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

/**
 * 解析转码服务返回的 JSON。
 * 常见形状：{ items: [...] }（rss2json）、{ feed: { entry: [...] } }（Google）。
 */
export function parseFeedJson(json: unknown): RawItem[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;

  const raw =
    (root.items as unknown[]) ??
    (root.entries as unknown[]) ??
    ((root.feed as Record<string, unknown> | undefined)?.entry as unknown[]) ??
    [];

  const out: RawItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;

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

/* ------------------------------------------------------------------ */

function blocksOf(xml: string, name: string): string[] {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, 'gi');
  return xml.match(re) ?? [];
}

function tagText(block: string, name: string): string | null {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = block.match(re);
  if (!m) return null;
  const v = decodeEntities(stripCdata(m[1])).trim();
  return v || null;
}

function attrOf(block: string, name: string, attr: string): string | null {
  const re = new RegExp(
    `<${name}\\b[^>]*\\b${attr}\\s*=\\s*["']([^"']+)["']`,
    'i',
  );
  const m = block.match(re);
  if (!m) return null;
  const v = decodeEntities(m[1]).trim();
  return v || null;
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

/** 去掉 HTML 标签 —— feed 的摘要基本都是 HTML */
export function stripHtml(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const ENTITIES: Record<string, string> = {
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

function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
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

function parseDate(s: string | null): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function pickString(o: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (Array.isArray(v)) {
      // Google feed 的 link 是数组：[ { href } ]
      for (const one of v) {
        const s = pickString(one as Record<string, unknown>, ['$t', 'value', 'href']);
        if (s) return s;
      }
      continue;
    }
    if (v && typeof v === 'object') {
      // Google feed 用 { $t: '...' }，有些用 { value }，链接用 { href }
      const obj = v as Record<string, unknown>;
      for (const inner of ['$t', 'value', 'href']) {
        const s = obj[inner];
        if (typeof s === 'string' && s.trim()) return s;
      }
    }
  }
  return null;
}
