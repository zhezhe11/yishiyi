/**
 * 记录读写 —— 统一主表 + 各域提升表 + 指标表的写入路径。
 *
 * 依据：《人类成长助手-需求与方案.md》§14.2、§16.4、§25.1
 */

import type { DbClient } from './client';
import { writeRecordMetrics } from './metrics';
import { recordChange } from './changes';
import { policyOf } from '@/lib/sensitivity/policy';
import type { Domain } from '@/lib/domain/types';
import type { SensitivityVerdict } from '@/lib/sensitivity/types';
import { isRemote, remote } from '@/lib/data/remote';

/**
 * 没有评估器时的兜底判定 —— fail closed。
 * T14 的评估器落地前，写入一律按"不外发"处理（§25.5）。
 */
export const CONSERVATIVE_VERDICT: SensitivityVerdict = {
  level: 'S4',
  sendMode: 'none',
  reasons: ['noEvaluator'],
};

export interface InsertRecordInput {
  userId: string;
  domain: Domain;
  kind: string;
  occurredAt: Date | string;
  endedAt?: Date | string | null;
  tz?: string | null;
  title?: string | null;
  note?: string | null;
  payload: Record<string, unknown>;
  confidence?: number | null;
  needsReview?: boolean;
  private?: boolean;
  /** 敏感度判定；不传则用 fail-closed 兜底 */
  verdict?: SensitivityVerdict;
  /** 判定所依据的策略版本，写入 record.sensitivity_policy_version */
  policyVersion?: string;
  source?: 'manual' | 'paste' | 'import' | 'voice' | 'ai';
  sourceRef?: Record<string, unknown> | null;
  /** 调用方自己会写变更日志时置 true，避免重复记两条 */
  skipChangeLog?: boolean;
}

export interface RecordRow {
  id: string;
  user_id: string;
  domain: string;
  kind: string;
  occurred_at: string;
  ended_at: string | null;
  tz: string | null;
  title: string | null;
  note: string | null;
  payload: Record<string, unknown>;
  confidence: number | null;
  needs_review: boolean;
  private: boolean;
  sensitivity: string;
  sensitivity_policy_version: string | null;
  sensitivity_reasons: string[];
  send_mode: string;
  source: string;
  source_ref: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** 各域的提升表写入器 */
const DOMAIN_WRITERS: Partial<
  Record<Domain, (db: DbClient, recordId: string, payload: Record<string, unknown>) => Promise<void>>
> = {
  state: async (db, recordId, p) => {
    await db.query(
      `insert into state_log
         (record_id, mood, sleep_hours, sleep_quality, energy, stress)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        recordId,
        numOrNull(p.mood),
        numOrNull(p.sleepHours),
        numOrNull(p.sleepQuality),
        numOrNull(p.energy),
        numOrNull(p.stress),
      ],
    );
  },
  sport: async (db, recordId, p) => {
    await db.query(
      `insert into workout
         (record_id, sport, duration_s, distance_m, sets, volume, rpe, is_pb)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        recordId,
        typeof p.sport === 'string' ? p.sport : 'other',
        p.durationMin === undefined ? null : Math.round(Number(p.durationMin) * 60),
        numOrNull(p.distanceKm) === null ? null : Number(p.distanceKm) * 1000,
        p.sets === undefined ? null : JSON.stringify(p.sets),
        numOrNull(p.volume),
        numOrNull(p.rpe),
        p.isPb === true,
      ],
    );
  },
};

function numOrNull(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 写入一条记录：主表 + 域提升表 + 指标表。
 *
 * 调用方负责把它包进事务，以及追加 sync_change（§28.2）。
 */
export async function insertRecord(
  db: DbClient,
  input: InsertRecordInput,
): Promise<{ id: string; createdAt: string }> {
  if (isRemote(db)) return remote('records.insertRecord', input);
  const verdict = input.verdict ?? CONSERVATIVE_VERDICT;
  const occurredAt = toDate(input.occurredAt);

  const rows = await db.query<{ id: string; created_at: string }>(
    `insert into record (
       user_id, domain, kind, occurred_at, ended_at, tz, title, note, payload,
       confidence, needs_review, private,
       sensitivity, sensitivity_policy_version, sensitivity_reasons, send_mode,
       source, source_ref
     ) values (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
     )
     returning id, created_at`,
    [
      input.userId,
      input.domain,
      input.kind,
      occurredAt,
      input.endedAt ? toDate(input.endedAt) : null,
      input.tz ?? null,
      input.title ?? null,
      input.note ?? null,
      JSON.stringify(input.payload),
      input.confidence ?? null,
      input.needsReview ?? false,
      input.private ?? false,
      verdict.level,
      input.policyVersion ?? null,
      JSON.stringify(verdict.reasons),
      verdict.sendMode,
      input.source ?? 'manual',
      input.sourceRef ? JSON.stringify(input.sourceRef) : null,
    ],
  );

  const row = rows[0];
  if (!row) throw new Error('insertRecord 未能取得新记录 id');

  const writer = DOMAIN_WRITERS[input.domain];
  if (writer) await writer(db, row.id, input.payload);

  // 大事件：任何域的 payload 里带 milestone 就记一条
  const milestone = input.payload.milestone;
  if (milestone && typeof milestone === 'object') {
    const m = milestone as Record<string, unknown>;
    await db.query(
      `insert into milestone (record_id, kind, magnitude, detail)
       values ($1, $2, $3, $4)`,
      [
        row.id,
        typeof m.kind === 'string' ? m.kind : 'other',
        numOrNull(m.magnitude),
        typeof m.detail === 'string' ? m.detail : null,
      ],
    );
  }

  await writeRecordMetrics(db, {
    userId: input.userId,
    recordId: row.id,
    domain: input.domain,
    payload: input.payload,
    occurredAt,
  });

  if (!input.skipChangeLog) {
    await recordChange(db, {
      userId: input.userId,
      tbl: 'record',
      rowId: row.id,
      op: 'upsert',
      fields: {
        domain: input.domain,
        kind: input.kind,
        occurred_at: occurredAt.toISOString(),
        title: input.title ?? null,
        note: input.note ?? null,
        payload: input.payload,
        private: input.private ?? false,
        sensitivity: verdict.level,
        send_mode: verdict.sendMode,
        source: input.source ?? 'manual',
      },
    });
  }

  return { id: row.id, createdAt: row.created_at };
}

export interface UpdateRecordInput {
  userId: string;
  id: string;
  title?: string | null;
  note?: string | null;
  payload?: Record<string, unknown>;
  occurredAt?: Date | string;
  endedAt?: Date | string | null;
  needsReview?: boolean;
  private?: boolean;
  verdict?: SensitivityVerdict;
  policyVersion?: string;
}

export async function updateRecord(
  db: DbClient,
  input: UpdateRecordInput,
): Promise<boolean> {
  if (isRemote(db)) return remote('records.updateRecord', input);
  const sets: string[] = [];
  const params: unknown[] = [input.userId, input.id];
  // 同时记下「这一次改了什么」，用于变更日志的字段级 delta
  const delta: Record<string, unknown> = {};
  const push = (frag: string, value: unknown, key = frag) => {
    params.push(value);
    sets.push(`${frag} = $${params.length}`);
    delta[key] = value;
  };

  if (input.title !== undefined) push('title', input.title);
  if (input.note !== undefined) push('note', input.note);
  if (input.payload !== undefined) {
    push('payload', JSON.stringify(input.payload));
  }
  if (input.occurredAt !== undefined) {
    push('occurred_at', toDate(input.occurredAt));
  }
  if (input.endedAt !== undefined) {
    push('ended_at', input.endedAt ? toDate(input.endedAt) : null);
  }
  if (input.needsReview !== undefined) push('needs_review', input.needsReview);
  if (input.private !== undefined) push('private', input.private);
  if (input.verdict) {
    push('sensitivity', input.verdict.level);
    push('sensitivity_reasons', JSON.stringify(input.verdict.reasons));
    push('send_mode', input.verdict.sendMode);
  }
  if (input.policyVersion !== undefined) {
    push('sensitivity_policy_version', input.policyVersion);
  }

  if (sets.length === 0) return false;

  sets.push('updated_at = now()');
  const rows = await db.query<{ id: string }>(
    `update record set ${sets.join(', ')}
      where id = $2 and user_id = $1 and deleted_at is null
      returning id`,
    params,
  );

  if (rows.length > 0) {
    // payload 在库里是 jsonb，日志里存对象本身，方便对端直接应用
    if (typeof delta.payload === 'string') {
      delta.payload = input.payload;
    }
    await recordChange(db, {
      userId: input.userId,
      tbl: 'record',
      rowId: input.id,
      op: 'upsert',
      fields: delta,
    });
  }

  return rows.length > 0;
}

/** 软删除（墓碑，§28.7：删除也走同一套 LWW，不会被复活） */
export async function softDeleteRecord(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<boolean> {
  if (isRemote(db)) return remote('records.softDeleteRecord', args);
  const rows = await db.query<{ id: string }>(
    `update record set deleted_at = now(), updated_at = now()
      where id = $2 and user_id = $1 and deleted_at is null
      returning id`,
    [args.userId, args.id],
  );
  if (rows.length > 0) {
    await recordChange(db, {
      userId: args.userId,
      tbl: 'record',
      rowId: args.id,
      op: 'delete',
    });
  }
  return rows.length > 0;
}

/** 清空：把当前用户的全部记录打成墓碑（与逐条删除同样的软删语义） */
export async function softDeleteAllRecords(
  db: DbClient,
  args: { userId: string },
): Promise<number> {
  if (isRemote(db)) return remote('records.softDeleteAllRecords', args);
  const rows = await db.query<{ id: string }>(
    `update record set deleted_at = now(), updated_at = now()
      where user_id = $1 and deleted_at is null
      returning id`,
    [args.userId],
  );
  return rows.length;
}

export async function getRecord(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<RecordRow | null> {
  if (isRemote(db)) return remote('records.getRecord', args);
  const rows = await db.query<RecordRow>(
    `select * from record
      where id = $2 and user_id = $1 and deleted_at is null`,
    [args.userId, args.id],
  );
  return rows[0] ?? null;
}

export interface ListRecordsOptions {
  domain?: Domain;
  from?: Date;
  to?: Date;
  kinds?: string[];
  needsReview?: boolean;
  limit?: number;
  offset?: number;
}

export async function listRecords(
  db: DbClient,
  args: { userId: string } & ListRecordsOptions,
): Promise<RecordRow[]> {
  if (isRemote(db)) return remote('records.listRecords', args);
  const params: unknown[] = [args.userId];
  const where: string[] = ['user_id = $1', 'deleted_at is null'];

  if (args.domain) {
    params.push(args.domain);
    where.push(`domain = $${params.length}`);
  }
  if (args.from) {
    params.push(toDate(args.from));
    where.push(`occurred_at >= $${params.length}`);
  }
  if (args.to) {
    params.push(toDate(args.to));
    where.push(`occurred_at < $${params.length}`);
  }
  if (args.kinds && args.kinds.length > 0) {
    params.push(args.kinds);
    where.push(`kind = any($${params.length}::text[])`);
  }
  if (args.needsReview !== undefined) {
    params.push(args.needsReview);
    where.push(`needs_review = $${params.length}`);
  }

  let sql = `select * from record where ${where.join(' and ')} order by occurred_at desc`;
  if (args.limit !== undefined) {
    params.push(args.limit);
    sql += ` limit $${params.length}`;
  }
  if (args.offset !== undefined) {
    params.push(args.offset);
    sql += ` offset $${params.length}`;
  }

  return db.query<RecordRow>(sql, params);
}

/**
 * 各域在时间范围内的记录数 —— 时间轴"空泳道默认不显示"要用（§33.2 ③）。
 */
export async function domainCounts(
  db: DbClient,
  args: { userId: string; from?: Date; to?: Date },
): Promise<Record<string, number>> {
  if (isRemote(db)) return remote('records.domainCounts', args);
  const rows = await db.query<{ domain: string; n: string }>(
    `select domain, count(*)::text as n
       from record
      where user_id = $1
        and deleted_at is null
        and ($2::timestamptz is null or occurred_at >= $2)
        and ($3::timestamptz is null or occurred_at <  $3)
      group by domain`,
    [args.userId, args.from ?? null, args.to ?? null],
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[r.domain] = Number(r.n);
  return out;
}

/**
 * 批量改敏感度 / 外发档位 —— 建议项"一键处理"用（§33.2 ④）。
 * 返回受影响的行数。
 */
export async function batchUpdateSensitivity(
  db: DbClient,
  args: {
    userId: string;
    ids: string[];
    set: { sensitivity?: string; sendMode?: string; private?: boolean };
    reasons?: string[];
  },
): Promise<number> {
  if (isRemote(db)) return remote('records.batchUpdateSensitivity', args);
  if (args.ids.length === 0) return 0;

  const sets: string[] = [];
  const params: unknown[] = [args.userId, args.ids];
  const push = (frag: string, value: unknown) => {
    params.push(value);
    sets.push(`${frag} = $${params.length}`);
  };

  if (args.set.sensitivity !== undefined) {
    push('sensitivity', args.set.sensitivity);
  }
  if (args.set.sendMode !== undefined) {
    push('send_mode', args.set.sendMode);
  }
  if (args.set.private !== undefined) {
    push('private', args.set.private);
  }
  if (args.reasons !== undefined) {
    push('sensitivity_reasons', JSON.stringify(args.reasons));
  }
  if (sets.length === 0) return 0;

  sets.push('updated_at = now()');
  const rows = await db.query<{ id: string }>(
    `update record set ${sets.join(', ')}
      where user_id = $1 and id = any($2::uuid[]) and deleted_at is null
      returning id`,
    params,
  );
  return rows.length;
}

/** 低置信记录（needs_review）查询 */
export async function listPending(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<RecordRow[]> {
  if (isRemote(db)) return remote('records.listPending', args);
  return listRecords(db, {
    userId: args.userId,
    needsReview: true,
    limit: args.limit ?? 50,
  });
}

export function toDate(v: Date | string): Date {
  const d = v instanceof Date ? v : new Date(v);
  // 无效日期交给数据库会报 "Invalid time value"，对用户毫无意义
  if (Number.isNaN(d.getTime())) {
    throw new Error('时间格式无效 —— 请检查日期是否填写正确');
  }
  return d;
}

export { policyOf };

export interface TitleSample {
  domain: string;
  kind: string;
  title: string | null;
}

/**
 * 最近若干条记录的「域 + kind + 标题」—— 用来归纳用户的分类习惯。
 * 只要标题，不取正文：先验不该把整张表搬进提示词。
 */
export async function listRecentTitles(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<TitleSample[]> {
  if (isRemote(db)) return remote('records.listRecentTitles', args);
  return db.query<TitleSample>(
    `select domain, kind, title
       from record
      where user_id = $1
        and deleted_at is null
        and title is not null
      order by occurred_at desc
      limit $2`,
    [args.userId, Math.min(args.limit ?? 120, 300)],
  );
}
