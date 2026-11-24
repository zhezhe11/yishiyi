/**
 * 日记 —— 关联页下面那块。
 *
 * 写入时就把它提到的东西连好（journal_entity），关系网读这张边表。
 * 新的 [[词]] 建成 topic 实体；已有的地点、书、人直接连过去。
 */

import type { DbClient } from './client';
import { upsertEntity } from './entities';
import { findMentions, type KnownEntity } from '@/lib/journal/mentions';
import type { EntityType } from '@/lib/domain/types';
import { isRemote, remote } from '@/lib/data/remote';

export interface JournalRow {
  id: string;
  body: string;
  created_at: string;
  updated_at: string;
  /** 这篇提到的实体 */
  links: Array<{ id: string; name: string; type: string }>;
}

export async function listJournal(
  db: DbClient,
  args: { userId: string; limit?: number; entityId?: string | null },
): Promise<JournalRow[]> {
  if (isRemote(db)) return remote('journal.listJournal', args);
  const params: unknown[] = [args.userId, args.limit ?? 100];
  let filter = '';
  if (args.entityId) {
    params.push(args.entityId);
    filter = `and exists (select 1 from journal_entity x
                           where x.journal_id = j.id and x.entity_id = $3)`;
  }

  return db.query<JournalRow>(
    `select j.id, j.body, j.created_at, j.updated_at,
            coalesce(
              (select json_agg(json_build_object('id', e.id, 'name', e.name, 'type', e.type)
                               order by e.name)
                 from journal_entity je join entity e on e.id = je.entity_id
                where je.journal_id = j.id),
              '[]'::json
            ) as links
       from journal j
      where j.user_id = $1 ${filter}
      order by j.created_at desc
      limit $2`,
    params,
  );
}

/** 已知实体 —— 自动匹配日记正文用 */
async function knownEntities(db: DbClient, userId: string): Promise<KnownEntity[]> {
  return db.query<KnownEntity>('select id, name, type from entity where user_id = $1', [userId]);
}

/** 把一篇日记和它提到的东西连起来（先清后连，改写正文时也走这里） */
async function relink(db: DbClient, userId: string, journalId: string, body: string) {
  const mentions = findMentions(body, await knownEntities(db, userId));

  await db.query('delete from journal_entity where journal_id = $1', [journalId]);
  for (const m of mentions) {
    const id =
      m.id ??
      (await upsertEntity(db, { userId, type: m.type as EntityType, name: m.name })).id;
    await db.query(
      `insert into journal_entity (journal_id, entity_id) values ($1, $2)
       on conflict do nothing`,
      [journalId, id],
    );
  }
  return mentions.length;
}

export async function addJournal(
  db: DbClient,
  args: { userId: string; body: string },
): Promise<{ id: string; links: number }> {
  if (isRemote(db)) return remote('journal.addJournal', args);
  const body = args.body.trim();
  if (!body) throw new Error('日记不能为空');

  const rows = await db.query<{ id: string }>(
    'insert into journal (user_id, body) values ($1, $2) returning id',
    [args.userId, body],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('日记写入失败');

  const links = await relink(db, args.userId, id, body);
  return { id, links };
}

export async function updateJournal(
  db: DbClient,
  args: { userId: string; id: string; body: string },
): Promise<void> {
  if (isRemote(db)) return remote('journal.updateJournal', args);
  const body = args.body.trim();
  if (!body) throw new Error('日记不能为空');
  await db.query(
    'update journal set body = $3, updated_at = now() where user_id = $1 and id = $2',
    [args.userId, args.id, body],
  );
  await relink(db, args.userId, args.id, body);
}

export async function deleteJournal(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  if (isRemote(db)) return remote('journal.deleteJournal', args);
  await db.query('delete from journal where user_id = $1 and id = $2', [args.userId, args.id]);
  // 只被这篇日记提到过的关键词，删了日记就成了孤点 —— 一并清掉
  await db.query(
    `delete from entity e
      where e.user_id = $1 and e.type = 'topic'
        and not exists (select 1 from journal_entity je where je.entity_id = e.id)
        and not exists (select 1 from record_entity re where re.entity_id = e.id)`,
    [args.userId],
  );
}
