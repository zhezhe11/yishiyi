/**
 * 本机数据导入。
 *
 * 浏览器里 IndexedDB 的旧数据库 → 账号。按 uuid 去重，重复导入不会翻倍。
 * 只接受 buildExport() 的形状；user_id 一律改写成会话用户。
 */

import type { DbClient } from '@/lib/db/client';
import { backfillLinks } from '@/lib/db/record-entities';
import { currentUser } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { errorJson, json } from '@/lib/server/request';

const MAX_BODY = 64 * 1024 * 1024;
const MAX_ROWS = 50_000;

type Row = Record<string, unknown>;

interface Bundle {
  format?: unknown;
  records?: unknown;
  entities?: unknown;
  entityLinks?: unknown;
  metrics?: unknown;
  terms?: unknown;
}

function rows(v: unknown): Row[] {
  if (!Array.isArray(v)) return [];
  return v.filter((r): r is Row => Boolean(r) && typeof r === 'object').slice(0, MAX_ROWS);
}

function jsonb(v: unknown): string {
  return JSON.stringify(v ?? {});
}

export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return errorJson('数据太大 —— 请分批导出后导入', 413);

    let bundle: Bundle;
    try {
      bundle = JSON.parse(text) as Bundle;
    } catch {
      return errorJson('不是合法 JSON', 400);
    }
    if (bundle.format !== 'yishiyi-export') return errorJson('不是本程序的导出包', 400);

    const db = await serverDb();
    const user = await currentUser(db, req);
    if (!user) return errorJson('请先登录', 401);

    const recs = rows(bundle.records);
    const ents = rows(bundle.entities);
    const links = rows(bundle.entityLinks);
    const metrics = rows(bundle.metrics);
    const terms = rows(bundle.terms);

    const imported = await db.transaction(async (tx: DbClient) => {
      let r = 0;
      for (const rec of recs) {
        if (typeof rec.id !== 'string' || typeof rec.domain !== 'string') continue;
        const res = await tx.query<{ id: string }>(
          `insert into record (
             id, user_id, domain, kind, occurred_at, ended_at, tz, title, note, payload,
             confidence, needs_review, private, sensitivity, sensitivity_policy_version,
             sensitivity_reasons, send_mode, source, source_ref, created_at, updated_at, deleted_at
           ) values (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
             coalesce($20::timestamptz, now()), coalesce($21::timestamptz, now()), $22
           )
           on conflict (id) do nothing
           returning id`,
          [
            rec.id,
            user.id,
            rec.domain,
            typeof rec.kind === 'string' ? rec.kind : 'other',
            rec.occurred_at,
            rec.ended_at ?? null,
            rec.tz ?? null,
            rec.title ?? null,
            rec.note ?? null,
            jsonb(rec.payload),
            typeof rec.confidence === 'number' ? rec.confidence : null,
            rec.needs_review === true,
            rec.private === true,
            typeof rec.sensitivity === 'string' ? rec.sensitivity : 'S1',
            rec.sensitivity_policy_version ?? null,
            jsonb(rec.sensitivity_reasons),
            typeof rec.send_mode === 'string' ? rec.send_mode : 'masked',
            typeof rec.source === 'string' ? rec.source : 'manual',
            rec.source_ref == null ? null : jsonb(rec.source_ref),
            rec.created_at ?? null,
            rec.updated_at ?? null,
            rec.deleted_at ?? null,
          ],
        );
        if (res[0]) r += 1;
      }

      let e = 0;
      for (const ent of ents) {
        if (typeof ent.id !== 'string' || typeof ent.name !== 'string') continue;
        const res = await tx.query<{ id: string }>(
          `insert into entity (id, user_id, type, name, attrs, created_at, updated_at)
           values ($1,$2,$3,$4,$5, coalesce($6::timestamptz, now()), coalesce($7::timestamptz, now()))
           on conflict (id) do nothing
           returning id`,
          [
            ent.id,
            user.id,
            typeof ent.type === 'string' ? ent.type : 'related',
            ent.name,
            jsonb(ent.attrs),
            ent.created_at ?? null,
            ent.updated_at ?? null,
          ],
        );
        if (res[0]) e += 1;
      }

      // 只连到自己的实体上
      const owned = new Set(
        (
          await tx.query<{ id: string }>('select id from entity where user_id = $1', [user.id])
        ).map((row) => row.id),
      );
      let l = 0;
      for (const link of links) {
        if (typeof link.from_id !== 'string' || typeof link.to_id !== 'string') continue;
        if (!owned.has(link.from_id) || !owned.has(link.to_id)) continue;
        const res = await tx.query<{ rel: string }>(
          `insert into entity_link (from_id, to_id, rel, weight, occurred_at)
           values ($1,$2,$3,$4,$5)
           on conflict do nothing
           returning rel`,
          [
            link.from_id,
            link.to_id,
            typeof link.rel === 'string' ? link.rel : 'related',
            typeof link.weight === 'number' ? link.weight : 1,
            link.occurred_at ?? null,
          ],
        );
        if (res[0]) l += 1;
      }

      let m = 0;
      for (const mv of metrics) {
        if (typeof mv.metric_key !== 'string' || typeof mv.occurred_at !== 'string') continue;
        if (typeof mv.value !== 'number') continue;
        const res = await tx.query<{ id: string }>(
          `insert into metric_value (user_id, metric_key, occurred_at, value, unit, record_id)
           values ($1,$2,$3,$4,$5,$6)
           on conflict do nothing
           returning id`,
          [
            user.id,
            mv.metric_key,
            mv.occurred_at,
            mv.value,
            mv.unit ?? null,
            typeof mv.record_id === 'string' ? mv.record_id : null,
          ],
        );
        if (res[0]) m += 1;
      }

      let t = 0;
      for (const term of terms) {
        if (typeof term.term !== 'string' || typeof term.category !== 'string') continue;
        const res = await tx.query<{ id: string }>(
          `insert into redact_term (user_id, term, category, strength, reversible, enabled)
           values ($1,$2,$3,$4,$5,$6)
           on conflict (user_id, term) do nothing
           returning id`,
          [
            user.id,
            term.term,
            term.category,
            typeof term.strength === 'string' ? term.strength : 'strong',
            term.reversible !== false,
            term.enabled !== false,
          ],
        );
        if (res[0]) t += 1;
      }

      return { records: r, entities: e, links: l, metrics: m, terms: t };
    });

    // 旧导出包里没有「记录 ↔ 实体」的边表，按 payload 重新抽一遍
    let relinked = 0;
    try {
      relinked = await backfillLinks(db, { userId: user.id });
    } catch (err) {
      console.warn('[migrate] 实体回填失败', err);
    }

    return json({ ok: true, imported, relinked });
  } catch (err) {
    console.error('[migrate]', err);
    return errorJson(err instanceof Error ? err.message.slice(0, 300) : '导入失败', 500);
  }
}
