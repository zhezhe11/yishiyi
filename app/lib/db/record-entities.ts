/**
 * 记录 ↔ 实体的边。
 *
 * 写入记录时抽一次实体，之后就能双向查：
 * 这条记录牵涉谁 / 这个东西出现在哪些记录里。
 */

import type { DbClient } from './client';
import { entityId, upsertEntity, linkEntities, type EntityRow } from './entities';
import { extractEntities, type EntityRef } from '@/lib/links/extract';
import type { RecordRow } from './records';

export interface RecordEntityRow extends EntityRow {
  role: string;
}

/**
 * 为一条记录建立与实体的边。
 *
 * 幂等：实体 id 由名字决定，边表主键是 (record, entity, role)，重复跑不会翻倍。
 * `entity_indexed_at` 用来标记「抽过了」—— 即使是零实体也要标，
 * 否则回填会反复扫那些本来就不产实体的域。
 */
export async function indexRecord(
  db: DbClient,
  args: {
    userId: string;
    recordId: string;
    domain: string;
    payload: Record<string, unknown>;
    /** 作品记录要靠标题/备注去匹配已知技能 */
    title?: string | null;
    note?: string | null;
  },
): Promise<number> {
  const refs = extractEntities(args.domain, args.payload);
  const found: Array<{ ref: EntityRef; id: string }> = [];

  for (const ref of refs) {
    const { id } = await upsertEntity(db, {
      userId: args.userId,
      type: ref.type,
      name: ref.name,
    });
    found.push({ ref, id });
    await db.query(
      `insert into record_entity (record_id, entity_id, role)
       values ($1, $2, $3)
       on conflict do nothing`,
      [args.recordId, id, ref.role],
    );
  }

  // 同一条记录里同时出现的东西，本身就是一条关系
  await deriveLinks(db, {
    userId: args.userId,
    domain: args.domain,
    found,
    title: args.title ?? null,
    note: args.note ?? null,
  });

  await db.query(
    'update record set entity_indexed_at = now() where id = $1',
    [args.recordId],
  );

  return refs.length;
}

/**
 * 从同一条记录里推出实体之间的关系。
 *
 * 只推**同一句话里同时成立**的：
 *   · 一本书和它的作者 → 书 authored_by 人
 *   · 作品标题/备注里出现了已知技能名 → 技能 evidence 作品
 *
 * 不做跨记录联想 —— 那需要模型，而且容易编。
 */
async function deriveLinks(
  db: DbClient,
  args: {
    userId: string;
    domain: string;
    found: Array<{ ref: EntityRef; id: string }>;
    title: string | null;
    note: string | null;
  },
): Promise<void> {
  const firstOf = (type: string) => args.found.find((f) => f.ref.type === type)?.id;

  // 书 → 作者
  const book = firstOf('book');
  const author = args.found.find((f) => f.ref.role === 'author')?.id;
  if (book && author) {
    await linkEntities(db, { fromId: book, toId: author, rel: 'authored_by' });
  }

  // 作品 → 技能：标题或备注里提到了已有的技能名
  if (args.domain === 'work') {
    const project = firstOf('project');
    const text = [args.title, args.note].filter(Boolean).join(' ');
    if (project && text) {
      const skills = await db.query<{ id: string; name: string }>(
        `select id, name from entity where user_id = $1 and type = 'skill'`,
        [args.userId],
      );
      for (const s of skills) {
        // 太短的名字容易误伤（比如「设计」会匹配到一大片）
        if (s.name.length < 2) continue;
        if (!text.includes(s.name)) continue;
        await linkEntities(db, { fromId: s.id, toId: project, rel: 'evidence' });
      }
    }
  }
}

/** 一条记录牵涉的实体 */
export async function entitiesForRecord(
  db: DbClient,
  args: { userId: string; recordId: string },
): Promise<RecordEntityRow[]> {
  return db.query<RecordEntityRow>(
    `select e.*, re.role
       from record_entity re
       join entity e on e.id = re.entity_id
      where re.record_id = $1 and e.user_id = $2
      order by re.role, e.name`,
    [args.recordId, args.userId],
  );
}

/** 一个实体出现在哪些记录里（反链） */
export async function recordsForEntity(
  db: DbClient,
  args: { userId: string; entityId: string; limit?: number },
): Promise<Array<RecordRow & { role: string }>> {
  return db.query<RecordRow & { role: string }>(
    `select r.*, re.role
       from record_entity re
       join record r on r.id = re.record_id
      where re.entity_id = $1 and r.user_id = $2 and r.deleted_at is null
      order by r.occurred_at desc
      limit $3`,
    [args.entityId, args.userId, args.limit ?? 100],
  );
}

/** 单个实体 */
export async function getEntityById(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<EntityRow | null> {
  const rows = await db.query<EntityRow>(
    'select * from entity where id = $1 and user_id = $2',
    [args.id, args.userId],
  );
  return rows[0] ?? null;
}

export interface EntityWithCount extends EntityRow {
  records: number;
}

/** 实体清单，带「出现在多少条记录里」 */
export async function listEntitiesWithCounts(
  db: DbClient,
  args: { userId: string; type?: string },
): Promise<EntityWithCount[]> {
  const params: unknown[] = [args.userId];
  let filter = '';
  if (args.type) {
    params.push(args.type);
    filter = 'and e.type = $2';
  }

  return db.query<EntityWithCount>(
    `select e.*, count(re.record_id)::int as records
       from entity e
       left join record_entity re on re.entity_id = e.id
      where e.user_id = $1 ${filter}
      group by e.id
      having count(re.record_id) > 0
      order by records desc, e.name`,
    params,
  );
}

/** 还没抽过实体的记录 —— 回填用 */
export async function recordsPendingIndex(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<Array<Pick<RecordRow, 'id' | 'domain' | 'payload' | 'title' | 'note'>>> {
  return db.query<Pick<RecordRow, 'id' | 'domain' | 'payload' | 'title' | 'note'>>(
    `select id, domain, payload, title, note
       from record
      where user_id = $1 and entity_indexed_at is null and deleted_at is null
      limit $2`,
    [args.userId, args.limit ?? 500],
  );
}

/**
 * 回填：把还没抽过的记录补上。
 *
 * 每次启动/刷新都调用，但没有待办时只是一次计数查询 —— 便宜。
 */
export async function backfillLinks(
  db: DbClient,
  args: { userId: string },
): Promise<number> {
  let linked = 0;
  for (;;) {
    const pending = await recordsPendingIndex(db, { userId: args.userId, limit: 200 });
    if (pending.length === 0) break;

    for (const r of pending) {
      linked += await indexRecord(db, {
        userId: args.userId,
        recordId: r.id,
        domain: r.domain,
        payload: (r.payload as Record<string, unknown>) ?? {},
        title: r.title ?? null,
        note: r.note ?? null,
      });
    }
    if (pending.length < 200) break;
  }
  return linked;
}

/** 导出给「实体 id」用 —— 界面里从名字到 id */
export { entityId };
