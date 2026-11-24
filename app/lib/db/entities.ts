/**
 * 实体读写 —— 技能/书/人/城市/项目/公司/学校 统一建模。
 *
 * 跨设备去重靠 uuidv5：同用户 + 同类型 + 同名 → 同一 ID（§28.6）。
 * 两台设备同时建"Python"技能会自动合并成一个，不产生两个技能。
 */

import { v5 as uuidv5 } from 'uuid';

import type { DbClient } from './client';
import { normalizeName } from '@/lib/domain/slug';
import type { EntityType } from '@/lib/domain/types';
import { isRemote, remote } from '@/lib/data/remote';

export type EntityRel =
  | 'evidence'
  | 'works_at'
  | 'studied_at'
  | 'mentor'
  | 'located_in'
  | 'related'
  /** 书 → 作者 */
  | 'authored_by';

/**
 * 实体 ID —— 内容寻址。
 * namespace 用 user_id，所以不同用户的同名实体不会碰撞。
 */
export function entityId(
  userId: string,
  type: EntityType,
  name: string,
): string {
  return uuidv5(`${type}:${normalizeName(name)}`, userId);
}

export interface EntityRow {
  id: string;
  user_id: string;
  type: string;
  name: string;
  attrs: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface UpsertEntityInput {
  userId: string;
  type: EntityType;
  name: string;
  attrs?: Record<string, unknown>;
  /** 同义写法：Py / Python / python3 */
  aliases?: string[];
}

/**
 * 写入或更新实体。
 * ID 由内容决定，因此天然幂等：同名重复写入只更新 attrs。
 */
export async function upsertEntity(
  db: DbClient,
  input: UpsertEntityInput,
): Promise<{ id: string; created: boolean }> {
  if (isRemote(db)) return remote('entities.upsertEntity', input);
  const id = entityId(input.userId, input.type, input.name);

  const rows = await db.query<{ id: string; inserted: boolean }>(
    `insert into entity (id, user_id, type, name, attrs)
     values ($1, $2, $3, $4, $5)
     on conflict (id) do update
       set attrs = entity.attrs || excluded.attrs,
           updated_at = now()
     returning id, (xmax = 0) as inserted`,
    [
      id,
      input.userId,
      input.type,
      input.name,
      JSON.stringify(input.attrs ?? {}),
    ],
  );

  for (const alias of input.aliases ?? []) {
    await db.query(
      `insert into entity_alias (entity_id, alias) values ($1, $2)
       on conflict do nothing`,
      [id, alias],
    );
  }

  return { id, created: rows[0]?.inserted === true };
}

/** 按名称找实体（含别名匹配） */
export async function findEntity(
  db: DbClient,
  args: { userId: string; type: EntityType; name: string },
): Promise<EntityRow | null> {
  if (isRemote(db)) return remote('entities.findEntity', args);
  const id = entityId(args.userId, args.type, args.name);
  const byId = await db.query<EntityRow>(
    'select * from entity where id = $1 and user_id = $2',
    [id, args.userId],
  );
  if (byId[0]) return byId[0];

  const byAlias = await db.query<EntityRow>(
    `select e.* from entity e
       join entity_alias a on a.entity_id = e.id
      where e.user_id = $1 and e.type = $2 and lower(a.alias) = lower($3)
      limit 1`,
    [args.userId, args.type, args.name],
  );
  return byAlias[0] ?? null;
}

export async function listEntities(
  db: DbClient,
  args: { userId: string; type?: EntityType },
): Promise<EntityRow[]> {
  if (isRemote(db)) return remote('entities.listEntities', args);
  if (args.type) {
    return db.query<EntityRow>(
      'select * from entity where user_id = $1 and type = $2 order by name',
      [args.userId, args.type],
    );
  }
  return db.query<EntityRow>(
    'select * from entity where user_id = $1 order by type, name',
    [args.userId],
  );
}

/** 建立实体之间的关系（技能→作品=证据、人→公司=就职） */
export async function linkEntities(
  db: DbClient,
  args: {
    fromId: string;
    toId: string;
    rel: EntityRel;
    weight?: number;
    occurredAt?: Date | null;
  },
): Promise<void> {
  if (isRemote(db)) return remote('entities.linkEntities', args);
  await db.query(
    `insert into entity_link (from_id, to_id, rel, weight, occurred_at)
     values ($1, $2, $3, $4, $5)
     on conflict (from_id, to_id, rel)
     do update set weight = excluded.weight,
                   occurred_at = coalesce(excluded.occurred_at, entity_link.occurred_at)`,
    [
      args.fromId,
      args.toId,
      args.rel,
      args.weight ?? 1,
      args.occurredAt ?? null,
    ],
  );
}

/** 取某实体的关系邻居 */
export async function relatedEntities(
  db: DbClient,
  args: { entityId: string; rel?: EntityRel },
): Promise<Array<EntityRow & { rel: string; weight: number }>> {
  if (isRemote(db)) return remote('entities.relatedEntities', args);
  if (args.rel) {
    return db.query<EntityRow & { rel: string; weight: number }>(
      `select e.*, l.rel, l.weight
         from entity_link l join entity e on e.id = l.to_id
        where l.from_id = $1 and l.rel = $2
        order by l.weight desc`,
      [args.entityId, args.rel],
    );
  }
  return db.query<EntityRow & { rel: string; weight: number }>(
    `select e.*, l.rel, l.weight
       from entity_link l join entity e on e.id = l.to_id
      where l.from_id = $1
      order by l.weight desc`,
    [args.entityId],
  );
}
