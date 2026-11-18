/**
 * 日记里提到了哪些东西。
 *
 * 两种写法：
 *   - `[[专注力]]`：显式链接。已有同名实体就连它，没有就新建一个「关键词」
 *   - 直接写「今天在泉州读纳瓦尔宝典」：已有的实体名出现在正文里就自动连上
 *
 * 自动匹配只认**已经存在**的实体，而且至少两个字 —— 单字匹配会把「书」「人」
 * 这类词连得到处都是。长名字优先，「纳瓦尔宝典」不会再被拆出一个「纳瓦尔」。
 */

export interface KnownEntity {
  id: string;
  name: string;
  type: string;
}

export interface Mention {
  /** 已有实体的 id；新的 [[词]] 为空 */
  id: string | null;
  name: string;
  type: string;
  explicit: boolean;
}

const MAX_NAME = 40;
const LINK = /\[\[([^\[\]\n]{1,40})\]\]/g;

export function findMentions(body: string, known: KnownEntity[]): Mention[] {
  const out: Mention[] = [];
  const seen = new Set<string>();
  const byName = new Map(known.map((k) => [k.name.toLowerCase(), k]));

  // ① 显式 [[词]]
  for (const m of body.matchAll(LINK)) {
    const name = m[1].trim();
    if (!name || name.length > MAX_NAME) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const hit = byName.get(key);
    out.push(
      hit
        ? { id: hit.id, name: hit.name, type: hit.type, explicit: true }
        : { id: null, name, type: 'topic', explicit: true },
    );
  }

  // ② 正文里直接出现的已有实体名。先把 [[…]] 挖掉，免得重复算
  const plain = body.replace(LINK, ' ').toLowerCase();
  const candidates = known
    .filter((k) => k.name.length >= 2 && !seen.has(k.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length);

  // 长的先占位：被占掉的区间不再给短名字用
  const taken: Array<[number, number]> = [];
  for (const k of candidates) {
    const needle = k.name.toLowerCase();
    let from = 0;
    let found = false;
    for (;;) {
      const i = plain.indexOf(needle, from);
      if (i === -1) break;
      const j = i + needle.length;
      if (!taken.some(([a, b]) => i < b && j > a)) {
        taken.push([i, j]);
        found = true;
      }
      from = i + 1;
    }
    if (found) {
      seen.add(needle);
      out.push({ id: k.id, name: k.name, type: k.type, explicit: false });
    }
  }

  return out;
}

/** 把正文切成「普通文字 / 链接」片段 —— 渲染日记时把提到的东西变成可点的 */
export function splitMentions(
  body: string,
  mentions: Array<{ id: string; name: string }>,
): Array<{ text: string; id?: string }> {
  if (mentions.length === 0) return [{ text: body }];

  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  const parts: Array<{ text: string; id?: string }> = [];
  let i = 0;
  let buf = '';

  outer: while (i < body.length) {
    // [[词]]：去掉括号，整体当一个链接
    if (body.startsWith('[[', i)) {
      const end = body.indexOf(']]', i + 2);
      if (end !== -1) {
        const name = body.slice(i + 2, end).trim();
        const hit = names.find((m) => m.name.toLowerCase() === name.toLowerCase());
        if (hit) {
          if (buf) parts.push({ text: buf });
          buf = '';
          parts.push({ text: name, id: hit.id });
          i = end + 2;
          continue;
        }
      }
    }
    for (const m of names) {
      if (m.name.length >= 2 && body.slice(i, i + m.name.length).toLowerCase() === m.name.toLowerCase()) {
        if (buf) parts.push({ text: buf });
        buf = '';
        parts.push({ text: body.slice(i, i + m.name.length), id: m.id });
        i += m.name.length;
        continue outer;
      }
    }
    buf += body[i];
    i += 1;
  }
  if (buf) parts.push({ text: buf });
  return parts;
}
