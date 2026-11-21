/**
 * 导入落库（§29.5、§29.6）。
 *
 * 与捕获管线共用同一套：域 schema 校验 → 敏感度评估 → 落库 → 同步日志。
 * 区别：导入是确定性的，confidence 恒为 1；且必须支持批量撤销。
 */

import { sha256Hex } from '@/lib/redact/hash';

import type { DbClient } from '@/lib/db/client';
import { insertRecord } from '@/lib/db/records';
import { appendChange } from '@/lib/db/sync';
import { upsertEntity, linkEntities } from '@/lib/db/entities';
import { validate } from '@/lib/json/validate';
import { DOMAIN_FIELD_SCHEMAS } from '@/lib/llm/schemas/envelope';
import { POLICY_VERSION } from '@/lib/sensitivity/policy';
import { evaluate } from '@/lib/sensitivity/evaluate';
import { redact } from '@/lib/redact';
import { hlcNow, type HLC } from '@/lib/sync/hlc';
import type { Level } from '@/lib/sensitivity/types';
import type { ImportResult } from './types';

export interface CommitImportInput {
  db: DbClient;
  userId: string;
  importerId: string;
  importerName: string;
  /** 导入源基线敏感度 —— 导入内容不得低于此级别（§24.6） */
  baseLevel: Level;
  result: ImportResult;
  deviceId?: string;
  hlc?: HLC;
  fileName?: string;
  fileHash?: string;
  /** 同一文件重复导入时是否强制执行 */
  force?: boolean;
  thirdPartyNamePolicy?: 'none' | 'keep';
}

export interface CommitImportResult {
  batchId: string;
  imported: number;
  skipped: number;
  skippedBy: Record<string, number>;
  entities: number;
  links: number;
  /** 同一个文件之前已经导过 */
  duplicateFile: boolean;
  hlc: HLC;
}

/** 计算文件指纹 —— 同一文件重复导入时直接提示（§29.6） */
export function fileFingerprint(text: string): string {
  return sha256Hex(text);
}

export async function commitImport(
  input: CommitImportInput,
): Promise<CommitImportResult> {
  const { db, userId, result } = input;
  const deviceId = input.deviceId ?? 'local';
  let hlc = input.hlc ?? { ms: 0, c: 0, node: deviceId };

  /* ① 同一文件是否已导过 */
  if (input.fileHash && !input.force) {
    const dup = await db.query<{ id: string }>(
      `select id from import_batch
        where user_id = $1 and importer_id = $2 and file_hash = $3
          and status in ('imported','partial')
        limit 1`,
      [userId, input.importerId, input.fileHash],
    );
    if (dup.length > 0) {
      return {
        batchId: dup[0].id,
        imported: 0,
        skipped: result.stats.total,
        skippedBy: { 同一文件已导入过: result.stats.total },
        entities: 0,
        links: 0,
        duplicateFile: true,
        hlc,
      };
    }
  }

  /* ② 建批次 */
  const batchRows = await db.query<{ id: string }>(
    `insert into import_batch
       (user_id, importer_id, source_name, file_name, file_hash, status, stats)
     values ($1, $2, $3, $4, $5, 'previewed', '{}'::jsonb)
     returning id`,
    [
      userId,
      input.importerId,
      input.importerName,
      input.fileName ?? null,
      input.fileHash ?? null,
    ],
  );
  const batchId = batchRows[0].id;

  /* ③ 已有 sourceRef —— 幂等依据 */
  const refs = result.records
    .map((r) => r.sourceRef)
    .filter((r): r is string => typeof r === 'string' && r.length > 0);
  const existing = new Set<string>();
  if (refs.length > 0) {
    const rows = await db.query<{ source_ref: string }>(
      `select ir.source_ref
         from import_row ir
         join import_batch b on b.id = ir.batch_id
        where b.user_id = $1 and ir.source_ref = any($2::text[])`,
      [userId, refs],
    );
    for (const r of rows) existing.add(r.source_ref);
  }

  const skippedBy: Record<string, number> = { ...result.stats.skippedBy };
  let imported = 0;
  let skipped = result.stats.skipped;

  /* ④ 逐条落库 */
  for (const [index, rec] of result.records.entries()) {
    const realRef = rec.sourceRef ?? null;
    // 没有稳定 ID 的来源也要能在批次里被追踪到 —— 否则撤销时找不到它。
    // 序号只在批次内唯一，不用于跨批次去重。
    const rowRef = realRef ?? `_:${index}`;

    if (realRef && existing.has(realRef)) {
      skipped += 1;
      skippedBy['已导入过'] = (skippedBy['已导入过'] ?? 0) + 1;
      await writeRow(db, batchId, rowRef, null, 'skipped', '已导入过');
      continue;
    }

    const checked = validate(rec.fields, DOMAIN_FIELD_SCHEMAS[rec.domain]);
    if (!checked.ok) {
      skipped += 1;
      const reason = checked.errors.slice(0, 2).join('；');
      skippedBy['字段不合法'] = (skippedBy['字段不合法'] ?? 0) + 1;
      await writeRow(db, batchId, rowRef, null, 'error', reason);
      continue;
    }

    // 扫一遍将要落库的文本，判定才算数
    const scan = redact(
      [rec.title ?? '', ...stringValues(rec.fields)].join(' '),
      { providerId: `import:${input.importerId}` },
    );

    const note = typeof rec.fields.note === 'string' ? rec.fields.note : null;
    const payload = { ...rec.fields };
    delete payload.note;

    const verdict = evaluate({
      domain: rec.domain,
      payload,
      note,
      source: {
        type: 'import',
        baseLevel: input.baseLevel,
        importerId: input.importerId,
      },
      // 导入不经过模型，所以用最保守的信任等级定外发上限
      providerTier: 'semi',
      redact: { counts: scan.counts, personCount: scan.personCount },
      thirdPartyNamePolicy: input.thirdPartyNamePolicy,
    });

    hlc = hlcNow(hlc);

    const inserted = await insertRecord(db, {
      userId,
      domain: rec.domain,
      kind: rec.kind,
      occurredAt: new Date(rec.occurredAt),
      title: rec.title ?? null,
      note,
      payload,
      confidence: 1,
      needsReview: false,
      verdict,
      policyVersion: POLICY_VERSION,
      source: 'import',
      sourceRef: realRef ? { importer: input.importerId, ref: realRef } : null,
      // 导入器自己按批次写日志（带批次 hlc 与 import_row），这里不再重复记
      skipChangeLog: true,
    });

    await appendChange(db, {
      userId,
      tbl: 'record',
      rowId: inserted.id,
      op: 'upsert',
      fields: {
        domain: rec.domain,
        kind: rec.kind,
        occurred_at: rec.occurredAt,
        title: rec.title ?? null,
        note,
        payload,
        sensitivity: verdict.level,
        send_mode: verdict.sendMode,
      },
      hlc,
      deviceId,
    });

    await writeRow(db, batchId, rowRef, inserted.id, 'ok', null);
    if (realRef) existing.add(realRef);
    imported += 1;
  }

  /* ⑤ 实体与关系 */
  const ids = new Map<string, string>();
  for (const e of result.entities) {
    const { id } = await upsertEntity(db, {
      userId,
      type: e.type,
      name: e.name,
      attrs: e.attrs,
      aliases: e.aliases,
    });
    ids.set(keyOf(e.type, e.name), id);
  }

  let links = 0;
  for (const l of result.links ?? []) {
    const from = ids.get(keyOf(l.from.type, l.from.name));
    const to = ids.get(keyOf(l.to.type, l.to.name));
    if (!from || !to) continue;
    await linkEntities(db, {
      fromId: from,
      toId: to,
      rel: l.rel,
      weight: l.weight,
      occurredAt: l.occurredAt ? new Date(l.occurredAt) : null,
    });
    links += 1;
  }

  /* ⑥ 收尾 */
  const status = imported === 0 ? 'failed' : skipped > 0 ? 'partial' : 'imported';
  await db.query(
    `update import_batch
        set status = $2, stats = $3, imported_at = now()
      where id = $1`,
    [
      batchId,
      status,
      JSON.stringify({
        total: result.stats.total,
        imported,
        skipped,
        skippedBy,
        entities: result.entities.length,
        links,
      }),
    ],
  );

  return {
    batchId,
    imported,
    skipped,
    skippedBy,
    entities: result.entities.length,
    links,
    duplicateFile: false,
    hlc,
  };
}

/* ------------------------------------------------------------------ */

async function writeRow(
  db: DbClient,
  batchId: string,
  sourceRef: string,
  recordId: string | null,
  status: 'ok' | 'skipped' | 'error',
  reason: string | null,
): Promise<void> {
  await db.query(
    `insert into import_row (batch_id, source_ref, record_id, status, reason)
     values ($1, $2, $3, $4, $5)
     on conflict (batch_id, source_ref) do update
       set record_id = excluded.record_id,
           status = excluded.status,
           reason = excluded.reason`,
    [batchId, sourceRef, recordId, status, reason],
  );
}

function keyOf(type: string, name: string): string {
  return `${type}:${name.toLowerCase()}`;
}

function stringValues(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(stringValues);
  if (v && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).flatMap(stringValues);
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* 撤销                                                                 */
/* ------------------------------------------------------------------ */

/**
 * 撤销一个导入批次：软删该批产生的记录（§29.5 第 ⑥ 步）。
 */
export async function revertImport(
  db: DbClient,
  args: { userId: string; batchId: string },
): Promise<number> {
  const rows = await db.query<{ record_id: string }>(
    `update record r
        set deleted_at = now(), updated_at = now()
       from import_row ir
      where ir.batch_id = $2
        and ir.record_id = r.id
        and r.user_id = $1
        and r.deleted_at is null
      returning r.id as record_id`,
    [args.userId, args.batchId],
  );

  await db.query(
    `update import_batch set status = 'reverted', reverted_at = now()
      where id = $1 and user_id = $2`,
    [args.batchId, args.userId],
  );

  return rows.length;
}

/** 列出某用户的导入批次（预览页与历史用） */
export async function listBatches(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<
  Array<{
    id: string;
    importer_id: string;
    source_name: string | null;
    file_name: string | null;
    status: string;
    stats: Record<string, unknown>;
    created_at: string;
    imported_at: string | null;
  }>
> {
  return db.query(
    `select id, importer_id, source_name, file_name, status, stats,
            created_at, imported_at
       from import_batch
      where user_id = $1
      order by created_at desc
      limit $2`,
    [args.userId, Math.min(args.limit ?? 20, 100)],
  );
}