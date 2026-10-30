/**
 * 全量导出 —— 在云端同步做完之前的临时保险。
 *
 * 导出的是**本机数据库里的全部内容**，包括已软删的记录。
 * API Key 只导出密文（换设备也解不开），这是有意为之。
 */

import type { DbClient } from '@/lib/db/client';
import type { RecordRow } from '@/lib/db/records';

export interface ExportBundle {
  format: 'yishiyi-export';
  version: 1;
  exportedAt: string;
  counts: Record<string, number>;
  records: RecordRow[];
  entities: Array<Record<string, unknown>>;
  entityLinks: Array<Record<string, unknown>>;
  metrics: Array<Record<string, unknown>>;
  providers: Array<Record<string, unknown>>;
  terms: Array<Record<string, unknown>>;
  queue: Array<Record<string, unknown>>;
  audit: Array<Record<string, unknown>>;
}

export async function buildExport(
  db: DbClient,
  userId: string,
): Promise<ExportBundle> {
  const [records, entities, links, metrics, providers, terms, queue, audit] =
    await Promise.all([
      db.query<RecordRow>(
        'select * from record where user_id = $1 order by occurred_at',
        [userId],
      ),
      db.query('select * from entity where user_id = $1', [userId]),
      db.query(
        `select l.* from entity_link l
           join entity e on e.id = l.from_id
          where e.user_id = $1`,
        [userId],
      ),
      db.query(
        'select metric_key, occurred_at, value, unit, record_id from metric_value where user_id = $1 order by occurred_at',
        [userId],
      ),
      db.query(
        `select id, name, protocol, base_url, api_key_enc, headers, models,
                tier, channel, is_default, created_at
           from provider_config where user_id = $1`,
        [userId],
      ),
      db.query(
        `select term, category, strength, reversible, enabled
           from redact_term where user_id = $1`,
        [userId],
      ),
      db.query(
        `select id, text, reason, detail, created_at, resolved_at
           from capture_queue where user_id = $1`,
        [userId],
      ),
      db.query(
        `select at, purpose, provider_name, provider_tier, mode, record_count,
                input_tokens, output_tokens, degrade_level, masked_counts
           from llm_audit where user_id = $1 order by at`,
        [userId],
      ),
    ]);

  return {
    format: 'yishiyi-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      records: records.length,
      entities: entities.length,
      metricValues: metrics.length,
      providers: providers.length,
    },
    records,
    entities,
    entityLinks: links,
    metrics,
    providers,
    terms,
    queue,
    audit,
  };
}

/** 人类可读的 Markdown 版 —— 方便直接翻看或贴进笔记 */
export function toMarkdown(bundle: ExportBundle): string {
  const byDomain = new Map<string, RecordRow[]>();
  for (const r of bundle.records) {
    if (r.deleted_at) continue;
    const list = byDomain.get(r.domain) ?? [];
    list.push(r);
    byDomain.set(r.domain, list);
  }

  const order = [
    'sport', 'body', 'state', 'skill', 'stage', 'geo', 'reading',
    'trend', 'finance', 'social', 'goal', 'work',
  ];

  const lines: string[] = [
    '# 壹时一 · 数据导出',
    '',
    `导出时间：${bundle.exportedAt.slice(0, 10)}　·　共 ${bundle.records.filter((r) => !r.deleted_at).length} 条记录`,
    '',
  ];

  for (const domain of order) {
    const list = byDomain.get(domain);
    if (!list || list.length === 0) continue;
    lines.push(`## ${domain}（${list.length}）`, '');
    for (const r of list) {
      const date = String(r.occurred_at).slice(0, 10);
      const note = r.note ? ` — ${r.note}` : '';
      lines.push(`- **${date}**　${r.title ?? '（未命名）'}${note}`);
    }
    lines.push('');
  }

  lines.push('---', '', '由壹时一导出。API Key 以密文形式存在于 JSON 版中，不在此文件里。');
  return lines.join('\n');
}

/** 触发浏览器下载 */
export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}