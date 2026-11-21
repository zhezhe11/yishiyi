/**
 * 来源核验 —— 纯函数，方便单独测。
 *
 * 只做我们真的能判断的事：
 *   · 域名本身是官方/一手 → A
 *   · 常见媒体 → B
 *   · 其他 → C
 *   · 标题相近、但来自不同域名 → 交叉印证，升到「已证实」
 *
 * 不做语义真伪判断 —— 那是模型的事，而且要把依据摆在明面上。
 */

import type { SearchHit } from '@/lib/search/client';
import type { AgentSource, SourceLevel, SourceVerdict } from './types';

const OFFICIAL = /(^|\.)(gov\.cn|gov|edu\.cn|edu|mil)$/i;
const OFFICIAL_HOSTS = [
  'github.com',
  'docs.github.com',
  'openai.com',
  'anthropic.com',
  'deepmind.google',
  'ai.meta.com',
  'blog.google',
  'learn.microsoft.com',
  'developer.mozilla.org',
];

const MEDIA = [
  '36kr.com',
  'sspai.com',
  'ifanr.com',
  'theverge.com',
  'techcrunch.com',
  'arstechnica.com',
  'wired.com',
  'nytimes.com',
  'reuters.com',
  'bloomberg.com',
  'mp.weixin.qq.com',
  'jiqizhixin.com',
  'qbitai.com',
  'infoq.cn',
  'v2ex.com',
  'news.ycombinator.com',
];

/** 明显不靠谱的域名（聚合农场、短链） */
const WEAK = /(^|\.)(bit\.ly|t\.cn|url\.cn|dwz\.cn)$/i;

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    // 去掉常见追踪参数，避免同一篇文章被算成两条
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|spm|from|ref|share_)/i.test(k)) u.searchParams.delete(k);
    }
    // 末尾斜杠在查询串前面，单独处理 pathname
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.toString();
  } catch {
    return url.trim();
  }
}

export function classifyHost(host: string): SourceLevel {
  if (!host) return 'C';
  if (WEAK.test(host)) return 'D';
  if (OFFICIAL.test(host)) return 'A';
  if (OFFICIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return 'A';
  if (MEDIA.some((h) => host === h || host.endsWith(`.${h}`))) return 'B';
  return 'C';
}

function baseVerdict(level: SourceLevel): SourceVerdict {
  if (level === 'A') return '已证实';
  if (level === 'B') return '媒体单源';
  if (level === 'D') return '存疑';
  return '单源待证';
}

/** 标题的粗相似度：按双字片段重叠，够用且不依赖分词库 */
export function titleSimilar(a: string, b: string): boolean {
  const grams = (s: string) => {
    const t = s.replace(/[\s\p{P}]/gu, '');
    const out = new Set<string>();
    for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return false;
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit += 1;
  return hit / Math.min(ga.size, gb.size) >= 0.6;
}

/** 去重 → 分级 → 交叉印证 */
export function assess(hits: SearchHit[]): AgentSource[] {
  const seen = new Set<string>();
  const sources: AgentSource[] = [];

  for (const h of hits) {
    const url = normalizeUrl(h.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const site = hostOf(url);
    const level = classifyHost(site);
    sources.push({
      title: h.title.trim() || url,
      url,
      site,
      snippet: h.snippet.trim(),
      publishedAt: h.publishedAt,
      level,
      verdict: baseVerdict(level),
      heat: h.heat ?? null,
      read: 'snippet',
    });
  }

  // 同一件事被两个独立域名报道 → 两边都算「已证实」
  for (const s of sources) {
    if (s.verdict === '已证实') continue;
    const peers = sources.filter(
      (o) => o !== s && o.site !== s.site && titleSimilar(o.title, s.title),
    );
    if (peers.length > 0) s.verdict = '已证实';
  }

  return sources;
}

/** 按新到旧、官方优先排一排，截断到 N 条 */
export function pickSources(sources: AgentSource[], limit = 8): AgentSource[] {
  return [...sources]
    .sort((a, b) => {
      const rank = { A: 0, B: 1, C: 2, D: 3 } as const;
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
    })
    .slice(0, limit);
}
