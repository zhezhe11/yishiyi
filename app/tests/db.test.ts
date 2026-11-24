/**
 * 数据访问层测试 —— 跑在 PGlite（真 Postgres 语义）上。
 *
 * 不起数据库服务：PGlite 是同一个 WASM Postgres 构建，
 * 与服务端 Postgres 的行为一致（§28.9）。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  CONSERVATIVE_VERDICT,
  batchUpdateSensitivity,
  domainCounts,
  getRecord,
  insertRecord,
  listPending,
  listRecords,
  softDeleteRecord,
  updateRecord,
} from '@/lib/db/records';
import { aggregateMetric, querySeries } from '@/lib/db/metrics';
import {
  entityId,
  findEntity,
  linkEntities,
  relatedEntities,
  upsertEntity,
} from '@/lib/db/entities';
import { appendChange, currentSeq, pullChanges } from '@/lib/db/sync';
import { appendAudit, auditSummary, listAudit } from '@/lib/db/audit';
import { hlcCompare, hlcNow, type HLC } from '@/lib/sync/hlc';

let db: PgliteDbClient;
let userId: string;
let userSeq = 0;

const NOW = new Date('2026-10-30T12:00:00.000Z');

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  userSeq += 1;
  const rows = await db.query<{ id: string }>(
    `insert into app_user (email, track) values ($1, 'career') returning id`,
    [`t${userSeq}@example.com`],
  );
  userId = rows[0].id;
});

describe('迁移', () => {
  it('重复执行是幂等的', async () => {
    const again = await migrate(db);
    expect(again.applied).toEqual([]);
  });

  it('核心表都建好了', async () => {
    const rows = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public' order by table_name`,
    );
    const names = rows.map((r) => r.table_name);
    for (const t of [
      'app_user',
      'record',
      'entity',
      'entity_alias',
      'entity_link',
      'metric_value',
      'state_log',
      'workout',
      'stage',
      'milestone',
      'goal',
      'habit',
      'habit_log',
      'provider_config',
      'redact_term',
      'llm_audit',
      'sync_change',
      'conflict',
      'import_batch',
      'import_row',
    ]) {
      expect(names).toContain(t);
    }
  });

  it('检索改平台直连后，search_config 表已删掉', async () => {
    const rows = await db.query<{ t: string | null }>(
      `select to_regclass('public.search_config')::text as t`,
    );
    expect(rows[0]?.t ?? null).toBeNull();
  });
});

describe('记录写入', () => {
  it('写入一条运动记录，并落到 workout 提升表', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run', distanceKm: 5, durationMin: 32 },
    });

    const row = await getRecord(db, { userId, id });
    expect(row?.domain).toBe('sport');
    expect(row?.payload).toMatchObject({ sport: 'run', distanceKm: 5 });

    const w = await db.query<{ sport: string; distance_m: number; duration_s: number }>(
      'select sport, distance_m, duration_s from workout where record_id = $1',
      [id],
    );
    expect(w[0].sport).toBe('run');
    expect(w[0].distance_m).toBe(5000);
    expect(w[0].duration_s).toBe(32 * 60);
  });

  it('写入一条状态记录，并落到 state_log', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'state',
      kind: 'mood',
      occurredAt: NOW,
      payload: { mood: 3, sleepHours: 7, energy: 2 },
    });

    const s = await db.query<{ mood: number; sleep_hours: number; energy: number }>(
      'select mood, sleep_hours, energy from state_log where record_id = $1',
      [id],
    );
    expect(s[0].mood).toBe(3);
    expect(s[0].sleep_hours).toBe(7);
    expect(s[0].energy).toBe(2);
  });

  it('没有评估器时 fail closed（不外发）', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run' },
    });
    const row = await getRecord(db, { userId, id });
    expect(row?.sensitivity).toBe('S4');
    expect(row?.send_mode).toBe('none');
    expect(row?.sensitivity_reasons).toEqual(['noEvaluator']);
    expect(CONSERVATIVE_VERDICT.level).toBe('S4');
    expect(CONSERVATIVE_VERDICT.sendMode).toBe('none');
  });

  it('传入判定后按判定写入', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'state',
      kind: 'mood',
      occurredAt: NOW,
      payload: { mood: 3 },
      verdict: { level: 'S2', sendMode: 'aggregate', reasons: ['state.mood'] },
      policyVersion: '1.0.0',
    });
    const row = await getRecord(db, { userId, id });
    expect(row?.sensitivity).toBe('S2');
    expect(row?.send_mode).toBe('aggregate');
    expect(row?.sensitivity_policy_version).toBe('1.0.0');
  });

  it('带 milestone 的记录会写进 milestone 表', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run', milestone: { kind: 'pb', magnitude: 5, detail: '最快 5 公里' } },
    });
    const m = await db.query<{ kind: string; magnitude: number }>(
      'select kind, magnitude from milestone where record_id = $1',
      [id],
    );
    expect(m[0].kind).toBe('pb');
    expect(m[0].magnitude).toBe(5);
  });
});

describe('指标写入 —— L2 跨域相关性的地基', () => {
  it('静态 metricKey 会写进 metric_value', async () => {
    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run', distanceKm: 5, durationMin: 32 },
    });

    const series = await querySeries(db, {
      userId,
      metricKey: 'sport.distance_km',
    });
    expect(series).toHaveLength(1);
    expect(series[0].v).toBe(5);
  });

  it('动态 metricKeyTemplate 会被替换', async () => {
    await insertRecord(db, {
      userId,
      domain: 'skill',
      kind: 'skill_level',
      occurredAt: NOW,
      payload: { name: 'Python', level: 4 },
    });

    const series = await querySeries(db, {
      userId,
      metricKey: 'skill.python.level',
    });
    expect(series).toHaveLength(1);
    expect(series[0].v).toBe(4);
  });

  it('单位会被写入', async () => {
    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run', distanceKm: 5 },
    });
    const rows = await db.query<{ unit: string }>(
      `select unit from metric_value where user_id = $1 and metric_key = 'sport.distance_km'`,
      [userId],
    );
    expect(rows[0].unit).toBe('km');
  });

  it('unitFrom 能取另一个字段的值', async () => {
    await insertRecord(db, {
      userId,
      domain: 'finance',
      kind: 'income',
      occurredAt: NOW,
      payload: { type: 'income', amount: 20000, currency: 'CNY' },
    });
    const rows = await db.query<{ unit: string }>(
      `select unit from metric_value where user_id = $1 and metric_key = 'finance.amount'`,
      [userId],
    );
    expect(rows[0].unit).toBe('CNY');
  });

  it('聚合统计由程序算', async () => {
    for (let i = 0; i < 3; i++) {
      await insertRecord(db, {
        userId,
        domain: 'state',
        kind: 'sleep',
        occurredAt: new Date(NOW.getTime() + i * 86_400_000),
        payload: { sleepHours: 6 + i },
      });
    }
    const agg = await aggregateMetric(db, {
      userId,
      metricKey: 'state.sleep_hours',
    });
    expect(agg.count).toBe(3);
    expect(agg.avg).toBeCloseTo(7, 5);
    expect(agg.min).toBe(6);
    expect(agg.max).toBe(8);
  });
});

describe('实体去重（uuidv5，§28.6）', () => {
  it('同名同类型得到同一个 ID', () => {
    const a = entityId(userId, 'skill', 'Python');
    const b = entityId(userId, 'skill', '  python  ');
    expect(a).toBe(b);
  });

  it('不同类型得到不同 ID', () => {
    expect(entityId(userId, 'skill', 'Python')).not.toBe(
      entityId(userId, 'book', 'Python'),
    );
  });

  it('不同用户得到不同 ID', () => {
    expect(entityId(userId, 'skill', 'Python')).not.toBe(
      entityId('00000000-0000-0000-0000-000000000000', 'skill', 'Python'),
    );
  });

  it('重复写入是幂等的', async () => {
    const first = await upsertEntity(db, { userId, type: 'skill', name: 'Python' });
    const second = await upsertEntity(db, { userId, type: 'skill', name: 'python' });
    expect(second.id).toBe(first.id);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);

    const rows = await db.query<{ n: string }>(
      'select count(*)::text as n from entity where user_id = $1',
      [userId],
    );
    expect(Number(rows[0].n)).toBe(1);
  });

  it('别名可以查到同一个实体', async () => {
    await upsertEntity(db, {
      userId,
      type: 'skill',
      name: 'Python',
      aliases: ['py', 'python3'],
    });
    const found = await findEntity(db, { userId, type: 'skill', name: 'py' });
    expect(found?.name).toBe('Python');
  });

  it('可以建立实体间关系', async () => {
    const skill = await upsertEntity(db, { userId, type: 'skill', name: 'Python' });
    const work = await upsertEntity(db, { userId, type: 'project', name: '我的项目' });
    await linkEntities(db, {
      fromId: skill.id,
      toId: work.id,
      rel: 'evidence',
      weight: 2,
    });
    const rels = await relatedEntities(db, { entityId: skill.id, rel: 'evidence' });
    expect(rels).toHaveLength(1);
    expect(rels[0].name).toBe('我的项目');
    expect(rels[0].weight).toBe(2);
  });
});

describe('同步变更日志（§28）', () => {
  it('追加与拉取', async () => {
    const hlc: HLC = hlcNow({ ms: 0, c: 0, node: 'device-a' });
    const { seq } = await appendChange(db, {
      userId,
      tbl: 'record',
      rowId: '00000000-0000-0000-0000-000000000001',
      op: 'upsert',
      fields: { note: '改了备注' },
      hlc,
      deviceId: 'device-a',
    });
    expect(Number(seq)).toBeGreaterThan(0);

    const pull = await pullChanges(db, { userId });
    expect(pull.changes).toHaveLength(1);
    expect(pull.changes[0].fields).toEqual({ note: '改了备注' });
    expect(pull.changes[0].hlc.node).toBe('device-a');
  });

  it('增量拉取只返回新变更', async () => {
    const hlc = hlcNow({ ms: 0, c: 0, node: 'device-a' });
    await appendChange(db, {
      userId,
      tbl: 'record',
      rowId: '00000000-0000-0000-0000-000000000002',
      op: 'upsert',
      fields: { a: 1 },
      hlc,
      deviceId: 'device-a',
    });
    const before = await currentSeq(db, { userId });
    const pull = await pullChanges(db, { userId, since: before });
    expect(pull.changes).toHaveLength(0);
  });

  it('HLC 在物理时间追上远端后推进逻辑计数', () => {
    const future = Date.now() + 10_000;
    const a: HLC = { ms: future, c: 0, node: 'a' };
    const b: HLC = { ms: future, c: 0, node: 'b' };
    const c = hlcNow(a, b);
    expect(c.ms).toBe(future);
    expect(c.c).toBe(1);
  });

  it('HLC 物理时间优先，其次逻辑计数，最后节点 ID —— 全序', () => {
    const a: HLC = { ms: 100, c: 0, node: 'a' };
    const b: HLC = { ms: 100, c: 0, node: 'b' };
    expect(hlcCompare(a, b)).toBeLessThan(0);
    expect(hlcCompare(b, a)).toBeGreaterThan(0);
    expect(hlcCompare(a, a)).toBe(0);
    // 物理时间优先于逻辑计数
    expect(hlcCompare({ ms: 99, c: 9, node: 'z' }, a)).toBeLessThan(0);
    // 逻辑计数优先于节点 ID
    expect(hlcCompare({ ms: 100, c: 1, node: 'a' }, b)).toBeGreaterThan(0);
  });
});

describe('审计（§27）', () => {
  it('写入并列出', async () => {
    await appendAudit(db, {
      userId,
      purpose: 'parse',
      providerName: '主力',
      providerTier: 'semi',
      mode: 'aggregate',
      recordCount: 3,
      inputTokens: 120,
      outputTokens: 40,
      latencyMs: 800,
      degradeLevel: 'prompt',
      maskedCounts: { PERSON: 2, ORG: 1 },
    });
    const rows = await listAudit(db, { userId });
    expect(rows).toHaveLength(1);
    expect(rows[0].mode).toBe('aggregate');
    expect(rows[0].masked_counts).toEqual({ PERSON: 2, ORG: 1 });
    expect(rows[0].degrade_level).toBe('prompt');
  });

  it('汇总按接入点分组', async () => {
    for (let i = 0; i < 3; i++) {
      await appendAudit(db, {
        userId,
        purpose: 'parse',
        providerName: '主力',
        providerTier: 'semi',
        mode: 'numbers',
        inputTokens: 10,
      });
    }
    const s = await auditSummary(db, { userId });
    expect(s.calls).toBeGreaterThanOrEqual(3);
    expect(s.byProvider[0].provider).toBe('主力');
    expect(s.byProvider[0].calls).toBeGreaterThanOrEqual(3);
  });

  it('失败也会留下审计', async () => {
    await appendAudit(db, {
      userId,
      purpose: 'parse',
      providerName: '主力',
      providerTier: 'semi',
      mode: 'none',
      errorCode: 'auth',
    });
    const rows = await listAudit(db, { userId });
    expect(rows.some((r) => r.error_code === 'auth')).toBe(true);
  });
});

describe('查询与更新', () => {
  it('按域与时间范围过滤', async () => {
    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run' },
    });
    await insertRecord(db, {
      userId,
      domain: 'state',
      kind: 'mood',
      occurredAt: NOW,
      payload: { mood: 3 },
    });

    const sportOnly = await listRecords(db, { userId, domain: 'sport' });
    expect(sportOnly).toHaveLength(1);

    const counts = await domainCounts(db, { userId });
    expect(counts.sport).toBe(1);
    expect(counts.state).toBe(1);
  });

  it('更新与软删除', async () => {
    const { id } = await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run' },
    });

    const ok = await updateRecord(db, {
      userId,
      id,
      title: '晨跑',
      verdict: { level: 'S1', sendMode: 'numbers', reasons: ['manual'] },
    });
    expect(ok).toBe(true);

    const row = await getRecord(db, { userId, id });
    expect(row?.title).toBe('晨跑');
    expect(row?.sensitivity).toBe('S1');

    expect(await softDeleteRecord(db, { userId, id })).toBe(true);
    expect(await getRecord(db, { userId, id })).toBeNull();
  });

  it('批量改敏感度', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await insertRecord(db, {
        userId,
        domain: 'social',
        kind: 'meet',
        occurredAt: NOW,
        payload: { personName: `朋友${i}`, activity: 'meet' },
      });
      ids.push(r.id);
    }

    const n = await batchUpdateSensitivity(db, {
      userId,
      ids,
      set: { sensitivity: 'S4', sendMode: 'none', private: true },
      reasons: ['batch'],
    });
    expect(n).toBe(3);

    const rows = await listRecords(db, { userId, domain: 'social' });
    expect(rows.every((r) => r.private)).toBe(true);
    expect(rows.every((r) => r.send_mode === 'none')).toBe(true);
  });

  it('待确认队列', async () => {
    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run' },
      needsReview: true,
    });
    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: NOW,
      payload: { sport: 'run' },
    });
    const pending = await listPending(db, { userId });
    expect(pending).toHaveLength(1);
  });
});

describe('事务', () => {
  it('回调抛错则回滚', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query(
          `insert into record (user_id, domain, kind, occurred_at, payload)
           values ($1, 'sport', 'run', $2, '{}'::jsonb)`,
          [userId, NOW],
        );
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const rows = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1',
      [userId],
    );
    expect(Number(rows[0].n)).toBe(0);
  });

  it('正常提交', async () => {
    await db.transaction(async (tx) => {
      await tx.query(
        `insert into record (user_id, domain, kind, occurred_at, payload)
         values ($1, 'sport', 'run', $2, '{}'::jsonb)`,
        [userId, NOW],
      );
    });
    const rows = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1',
      [userId],
    );
    expect(Number(rows[0].n)).toBe(1);
  });
});
