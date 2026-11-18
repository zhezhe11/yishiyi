/**
 * 关系网的数据 —— 纯函数，不碰数据库，好测。
 *
 * 三种节点：
 *   - 板块（hub）：每个有记录的域一个，是图的骨架。点它进那个板块
 *   - 实体：记录里抽出来的地点、书、人、技能……以及日记里的 [[关键词]]。
 *     点它进它出现最多的那个板块；关键词没有板块，点了看提到它的日记
 *   - 日记：每篇一个小点，连到它提到的东西
 *
 * 没有任何连线的实体不画 —— 孤点只会让图看起来更乱，不会多说什么。
 */

import { DOMAIN_META } from '@/lib/local/presentation';
import type { Domain } from '@/lib/domain/types';

export type GraphNodeKind = 'hub' | 'entity' | 'journal';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  /** 实体类型（place / book / topic …）；板块为域名，日记为 journal */
  type: string;
  color: string;
  /** 半径的相对值，按连接多少算 */
  size: number;
  /** 点了去哪。日记和关键词为空（页面自己处理） */
  href: string | null;
  /** 实体的主板块 / 板块自身的域 */
  domain: Domain | null;
}

export interface GraphLink {
  source: string;
  target: string;
  weight: number;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

export interface GraphInput {
  domainCounts: Array<{ domain: string; n: number }>;
  entities: Array<{ id: string; name: string; type: string }>;
  /** 实体在各个域里出现的次数 */
  entityDomains: Array<{ entity_id: string; domain: string; n: number }>;
  entityLinks: Array<{ from_id: string; to_id: string; weight: number }>;
  journals: Array<{ id: string; created_at: string | Date }>;
  journalLinks: Array<{ journal_id: string; entity_id: string }>;
}

/** 域 → 它在界面上的位置（合并后的页面 + 标签） */
export const DOMAIN_ROUTE: Record<Domain, string> = {
  state: '/body?tab=state',
  body: '/body?tab=training',
  sport: '/body?tab=training',
  skill: '/growth?tab=skills',
  work: '/growth?tab=work',
  geo: '/journey?tab=cities',
  reading: '/journey?tab=books',
  finance: '/life?tab=finance',
  social: '/life?tab=social',
  goal: '/life?tab=goal',
  stage: '/timeline?tab=events',
  trend: '/timeline?tab=trends',
};

export const TOPIC_COLOR = '#C9A464';
export const JOURNAL_COLOR = '#A6B1AB';

export function hubId(domain: string): string {
  return `d:${domain}`;
}
export function journalNodeId(id: string): string {
  return `j:${id}`;
}

export function buildGraph(input: GraphInput): GraphData {
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const degree = new Map<string, number>();
  const bump = (id: string, by = 1) => degree.set(id, (degree.get(id) ?? 0) + by);

  const link = (source: string, target: string, weight: number) => {
    links.push({ source, target, weight });
    bump(source);
    bump(target);
  };

  // ── 实体的主板块：出现次数最多的那个域 ──
  const primary = new Map<string, { domain: string; n: number }>();
  for (const row of input.entityDomains) {
    const cur = primary.get(row.entity_id);
    if (!cur || row.n > cur.n) primary.set(row.entity_id, { domain: row.domain, n: row.n });
  }

  // ── 板块 ──
  const hubs = new Set<string>();
  for (const { domain } of input.domainCounts) {
    if (!(domain in DOMAIN_META)) continue;
    hubs.add(domain);
  }

  // ── 边：实体 ↔ 板块 ──
  const entityIds = new Set(input.entities.map((e) => e.id));
  for (const row of input.entityDomains) {
    if (!entityIds.has(row.entity_id) || !hubs.has(row.domain)) continue;
    link(hubId(row.domain), row.entity_id, row.n);
  }

  // ── 边：实体 ↔ 实体（无向，去重） ──
  const pairSeen = new Set<string>();
  for (const l of input.entityLinks) {
    if (!entityIds.has(l.from_id) || !entityIds.has(l.to_id) || l.from_id === l.to_id) continue;
    const key = l.from_id < l.to_id ? `${l.from_id}|${l.to_id}` : `${l.to_id}|${l.from_id}`;
    if (pairSeen.has(key)) continue;
    pairSeen.add(key);
    link(l.from_id, l.to_id, l.weight);
  }

  // ── 边：日记 ↔ 实体 ──
  const journalHasLink = new Set<string>();
  for (const l of input.journalLinks) {
    if (!entityIds.has(l.entity_id)) continue;
    link(journalNodeId(l.journal_id), l.entity_id, 1);
    journalHasLink.add(l.journal_id);
  }

  // ── 节点 ──
  for (const domain of hubs) {
    const meta = DOMAIN_META[domain as Domain];
    nodes.push({
      id: hubId(domain),
      kind: 'hub',
      label: meta.label,
      type: domain,
      color: meta.dot,
      size: 2.4 + Math.min(2.4, Math.sqrt(degree.get(hubId(domain)) ?? 0) * 0.45),
      href: DOMAIN_ROUTE[domain as Domain] ?? null,
      domain: domain as Domain,
    });
  }

  for (const e of input.entities) {
    const d = degree.get(e.id) ?? 0;
    if (d === 0) continue; // 孤点不画
    const main = primary.get(e.id)?.domain as Domain | undefined;
    const isTopic = e.type === 'topic';
    nodes.push({
      id: e.id,
      kind: 'entity',
      label: e.name,
      type: e.type,
      color: isTopic ? TOPIC_COLOR : main ? DOMAIN_META[main].dot : TOPIC_COLOR,
      size: 1 + Math.min(2.2, Math.sqrt(d) * 0.55),
      href: main ? (DOMAIN_ROUTE[main] ?? null) : null,
      domain: main ?? null,
    });
  }

  for (const j of input.journals) {
    if (!journalHasLink.has(j.id)) continue;
    const at = new Date(j.created_at);
    nodes.push({
      id: journalNodeId(j.id),
      kind: 'journal',
      label: `${at.getMonth() + 1}/${at.getDate()} 日记`,
      type: 'journal',
      color: JOURNAL_COLOR,
      size: 0.8,
      href: null,
      domain: null,
    });
  }

  // 板块之间没有直接的边时图会散成几团。没有实体的板块给一条到最大板块的弱边，
  // 让它们留在画面里
  const present = new Set(nodes.map((n) => n.id));
  const kept = links.filter((l) => present.has(l.source) && present.has(l.target));
  const hubList = [...hubs];
  if (hubList.length > 1) {
    const biggest = hubList
      .map((d) => ({ d, k: degree.get(hubId(d)) ?? 0 }))
      .sort((a, b) => b.k - a.k)[0].d;
    for (const d of hubList) {
      if (d === biggest || (degree.get(hubId(d)) ?? 0) > 0) continue;
      kept.push({ source: hubId(d), target: hubId(biggest), weight: 0.2 });
    }
  }

  return { nodes, links: kept };
}

/** 某个节点和哪些节点直接相连 —— 悬停高亮用 */
export function neighborsOf(data: GraphData, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (const l of data.links) {
    if (l.source === id) out.add(l.target);
    if (l.target === id) out.add(l.source);
  }
  return out;
}
