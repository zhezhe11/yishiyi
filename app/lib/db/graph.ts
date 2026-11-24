/**
 * 关系网要的原始数据 —— 一次读齐，交给 lib/graph/build 拼成图。
 */

import type { DbClient } from './client';
import type { GraphInput } from '@/lib/graph/build';
import { isRemote, remote } from '@/lib/data/remote';

export async function loadGraphInput(
  db: DbClient,
  args: { userId: string },
): Promise<GraphInput> {
  if (isRemote(db)) return remote('graph.loadGraphInput', args);
  const u = [args.userId];

  const [domainCounts, entities, entityDomains, entityLinks, journals, journalLinks] =
    await Promise.all([
      db.query<{ domain: string; n: number }>(
        `select domain, count(*)::int as n from record
          where user_id = $1 and deleted_at is null
          group by domain`,
        u,
      ),
      db.query<{ id: string; name: string; type: string }>(
        'select id, name, type from entity where user_id = $1',
        u,
      ),
      db.query<{ entity_id: string; domain: string; n: number }>(
        `select re.entity_id, r.domain, count(*)::int as n
           from record_entity re
           join record r on r.id = re.record_id
          where r.user_id = $1 and r.deleted_at is null
          group by re.entity_id, r.domain`,
        u,
      ),
      db.query<{ from_id: string; to_id: string; weight: number }>(
        `select l.from_id, l.to_id, l.weight
           from entity_link l join entity e on e.id = l.from_id
          where e.user_id = $1`,
        u,
      ),
      db.query<{ id: string; created_at: string }>(
        'select id, created_at from journal where user_id = $1 order by created_at desc limit 300',
        u,
      ),
      db.query<{ journal_id: string; entity_id: string }>(
        `select je.journal_id, je.entity_id
           from journal_entity je join journal j on j.id = je.journal_id
          where j.user_id = $1`,
        u,
      ),
    ]);

  return { domainCounts, entities, entityDomains, entityLinks, journals, journalLinks };
}
