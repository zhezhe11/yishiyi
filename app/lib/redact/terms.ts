/**
 * 词典匹配。
 *
 * 内置敏感词 + 用户自定义词（§25.7 的 redact_term 表）。
 *
 * 实现选择：用 **trie** 而不是 Aho-Corasick。
 * 两者都是多模式匹配，trie 是 O(n × 最长词长)，对几万字的文本、
 * 几百个词完全够用；Aho-Corasick 的优势要到词表上万才体现。
 * 这里选 trie —— 代码更短、更容易验证正确。
 */

import { normalizeWithMap, toOriginalRange } from './normalize';
import type { PlaceholderKind } from './placeholders';

export type TermCategory = 'person' | 'org' | 'loc' | 'secret' | 'custom';

export interface TermEntry {
  term: string;
  category: TermCategory;
  strength: 'strong' | 'weak';
  /** 可逆 = 占位符可还原；不可逆 = 一律用哈希式占位 */
  reversible?: boolean;
}

export interface TermMatch {
  start: number;
  end: number;
  entry: TermEntry;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  entries: TermEntry[];
}

export class TermMatcher {
  private readonly root: TrieNode = { children: new Map(), entries: [] };
  private readonly maxLen: number;

  constructor(entries: TermEntry[]) {
    let max = 0;
    for (const entry of entries) {
      const key = entry.term.normalize('NFKC').toLowerCase().replace(/[\s　 ]+/g, '');
      if (key.length === 0) continue;
      max = Math.max(max, key.length);
      let node = this.root;
      for (const ch of key) {
        let next = node.children.get(ch);
        if (!next) {
          next = { children: new Map(), entries: [] };
          node.children.set(ch, next);
        }
        node = next;
      }
      node.entries.push(entry);
    }
    this.maxLen = max;
  }

  get size(): number {
    return this.maxLen === 0 ? 0 : 1;
  }

  /**
   * 在原文中查找所有词命中，返回原文坐标。
   */
  find(text: string): TermMatch[] {
    if (this.maxLen === 0) return [];

    const { norm, map } = normalizeWithMap(text);
    const matches: TermMatch[] = [];

    for (let i = 0; i < norm.length; i++) {
      let node = this.root;
      let j = i;
      // 沿 trie 向前走，收集所有命中
      while (j < norm.length) {
        const next = node.children.get(norm[j]);
        if (!next) break;
        node = next;
        j += 1;
        for (const entry of node.entries) {
          const range = toOriginalRange(map, i, j);
          if (range) matches.push({ ...range, entry });
        }
      }
    }

    return matches;
  }
}

/**
 * 重叠消解：同一段文本被多个规则命中时，保留优先级高的。
 * 优先级：先命中的 > 更长的 > 强度更高的。
 */
export interface Span {
  start: number;
  end: number;
  /** 规则优先级，数字小的优先 */
  priority: number;
  kind: PlaceholderKind;
  value: string;
  /** 是否可还原；false → 哈希占位符，无法反推原值 */
  reversible?: boolean;
}

export function resolveOverlaps(spans: Span[]): Span[] {
  if (spans.length === 0) return [];

  const sorted = [...spans].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.end - b.end;
  });

  const kept: Span[] = [];
  let cursor = -1;
  for (const s of sorted) {
    if (s.start < cursor) continue; // 与已保留的片段重叠
    kept.push(s);
    cursor = s.end;
  }
  return kept;
}
