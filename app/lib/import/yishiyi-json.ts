/**
 * 壹时一导出包导入器。
 *
 * 「设置 › 数据 › 导出」导出的 JSON 就是这个格式。用途很具体：
 * **换设备、换域名（比如把应用部署到自己的服务器）之后，靠它把数据搬过去** ——
 * 浏览器的数据按来源域名隔离，换个域名就是另一个空库。
 *
 * 导出的 API Key 是设备绑定的密文，换设备解不开（这是有意为之，见 export.ts），
 * 所以接入点不在这个导入器的范围内 —— 到了新站点重新填一次 Key 即可。
 */

import { DOMAIN_KINDS, type Domain, type EntityType } from '@/lib/domain/types';
import type { EntityRel } from '@/lib/db/entities';
import {
  bumpSkip,
  emptyResult,
  type Importer,
  type ImportResult,
  type ImportedEntity,
  type ImportedLink,
  type ImportedRecord,
} from './types';

export const yishiyiJsonImporter: Importer = {
  id: 'yishiyi-json',
  name: '壹时一导出包',
  baseLevel: 'S1',
  thirdPartyRisk: 'none',
  note: '自己导出的数据，含全部记录、实体与关系。API Key 是设备绑定的密文，换设备解不开 —— 到了新站点要重新填一次。',
};

const ENTITY_TYPES = new Set<EntityType>([
  'skill',
  'book',
  'person',
  'place',
  'project',
  'company',
  'school',
]);

const RELS = new Set<EntityRel>([
  'evidence',
  'works_at',
  'studied_at',
  'mentor',
  'located_in',
  'related',
]);

export function parseYishiyiJson(text: string): ImportResult {
  const result = emptyResult();

  let bundle: Record<string, unknown>;
  try {
    bundle = JSON.parse(text) as Record<string, unknown>;
  } catch {
    result.warnings.push({ reason: '不是合法的 JSON' });
    bumpSkip(result.stats, '不是合法的 JSON');
    return result;
  }

  if (bundle.format !== 'yishiyi-export') {
    result.warnings.push({ reason: '不是壹时一导出包（缺少 format: yishiyi-export）' });
    bumpSkip(result.stats, '格式不对');
    return result;
  }

  /* ── 记录 ── */
  const rows = Array.isArray(bundle.records) ? bundle.records : [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') {
      bumpSkip(result.stats, '记录格式不对');
      continue;
    }
    const r = raw as Record<string, unknown>;

    const domain = String(r.domain ?? '') as Domain;
    if (!DOMAIN_KINDS[domain]) {
      bumpSkip(result.stats, '未知域');
      result.warnings.push({ sourceRef: String(r.id ?? ''), reason: `未知域：${r.domain}` });
      continue;
    }

    const kind = String(r.kind ?? '');
    if (kind && !DOMAIN_KINDS[domain].includes(kind)) {
      bumpSkip(result.stats, '域里没有这个 kind');
      result.warnings.push({ sourceRef: String(r.id ?? ''), reason: `${domain} 没有 ${kind}` });
      continue;
    }

    const occurredAt = String(r.occurred_at ?? '');
    if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) {
      bumpSkip(result.stats, '时间不对');
      result.warnings.push({ sourceRef: String(r.id ?? ''), reason: '时间缺失或无法解析' });
      continue;
    }

    result.records.push({
      domain,
      kind: kind || 'record',
      occurredAt,
      title: typeof r.title === 'string' ? r.title : null,
      fields:
        r.payload && typeof r.payload === 'object'
          ? (r.payload as Record<string, unknown>)
          : {},
      // 用原 id 当幂等键 —— 同一个包导两次不会写两遍
      sourceRef: typeof r.id === 'string' ? r.id : null,
    });
  }

  /* ── 实体 ── */
  const ents = Array.isArray(bundle.entities) ? bundle.entities : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const raw of ents) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    const type = String(e.type ?? '') as EntityType;
    const name = String(e.name ?? '').trim();
    if (!ENTITY_TYPES.has(type) || !name) {
      bumpSkip(result.stats, '实体类型不认识');
      continue;
    }
    if (typeof e.id === 'string') byId.set(e.id, e);

    const entity: ImportedEntity = {
      type,
      name,
      aliases: Array.isArray(e.aliases) ? (e.aliases as string[]) : [],
      attrs:
        e.attrs && typeof e.attrs === 'object'
          ? (e.attrs as Record<string, unknown>)
          : {},
    };
    result.entities.push(entity);
  }

  /* ── 关系：包里的 from_id/to_id 是 uuid，要换回 名字 ── */
  const links = Array.isArray(bundle.entityLinks) ? bundle.entityLinks : [];
  for (const raw of links) {
    if (!raw || typeof raw !== 'object') continue;
    const l = raw as Record<string, unknown>;

    const from = byId.get(String(l.from_id ?? ''));
    const to = byId.get(String(l.to_id ?? ''));
    if (!from || !to) {
      bumpSkip(result.stats, '关系两端对不上');
      continue;
    }
    const rel = String(l.rel ?? '') as EntityRel;
    if (!RELS.has(rel)) {
      bumpSkip(result.stats, '关系类型不认识');
      continue;
    }

    const link: ImportedLink = {
      from: { type: from.type as EntityType, name: String(from.name) },
      to: { type: to.type as EntityType, name: String(to.name) },
      rel,
    };
    if (typeof l.weight === 'number') link.weight = l.weight;
    if (typeof l.occurred_at === 'string') link.occurredAt = l.occurred_at;
    result.links.push(link);
  }

  result.stats.total = result.records.length + result.entities.length + result.links.length;
  result.stats.imported =
    result.records.length + result.entities.length + result.links.length;
  return result;
}

/** 供 UI 显示用的粗略统计 */
export function looksLikeExport(text: string): boolean {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    return o?.format === 'yishiyi-export';
  } catch {
    return false;
  }
}

export type { ImportedRecord };
