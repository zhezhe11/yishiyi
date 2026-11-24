/**
 * 跟踪清单的读写。
 *
 * 一个主题一行；命中过的链接单独一张表，用 URL 判断「见过没有」。
 * 只记 URL/标题，「有没有新进展」由检索结果与这张表对比得出。
 */

import type { DbClient } from './client';
import { isRemote, remote } from '@/lib/data/remote';

export interface WatchTopicRow {
  id: string;
  topic: string;
  query: string;
  created_at: string;
  last_checked_at: string | null;
  last_summary: string | null;
}

export async function listWatchTopics(
  db: DbClient,
  userId: string,
): Promise<WatchTopicRow[]> {
  if (isRemote(db)) return remote('watch.listWatchTopics', { userId });
  return db.query<WatchTopicRow>(
    `select id, topic, query, created_at, last_checked_at, last_summary
       from watch_topic
      where user_id = $1
      order by created_at desc`,
    [userId],
  );
}

export async function addWatchTopic(
  db: DbClient,
  args: { userId: string; topic: string; query?: string },
): Promise<WatchTopicRow> {
  if (isRemote(db)) return remote('watch.addWatchTopic', args);
  const topic = args.topic.trim().slice(0, 60);
  const rows = await db.query<WatchTopicRow>(
    `insert into watch_topic (user_id, topic, query)
     values ($1, $2, $3)
     on conflict (user_id, topic) do update set query = excluded.query
     returning id, topic, query, created_at, last_checked_at, last_summary`,
    [args.userId, topic, (args.query ?? topic).slice(0, 80)],
  );
  return rows[0];
}

export async function removeWatchTopic(
  db: DbClient,
  args: { userId: string; topic: string },
): Promise<boolean> {
  if (isRemote(db)) return remote('watch.removeWatchTopic', args);
  const rows = await db.query<{ id: string }>(
    `delete from watch_topic
      where user_id = $1 and topic = $2
      returning id`,
    [args.userId, args.topic.trim().slice(0, 60)],
  );
  return rows.length > 0;
}

export async function watchUrls(db: DbClient, topicId: string): Promise<Set<string>> {
  if (isRemote(db)) return remote('watch.watchUrls', { topicId });
  const rows = await db.query<{ url: string }>(
    'select url from watch_hit where topic_id = $1',
    [topicId],
  );
  return new Set(rows.map((r) => r.url));
}

export async function recordWatchHits(
  db: DbClient,
  args: {
    userId: string;
    topicId: string;
    hits: Array<{ url: string; title: string }>;
    seen: Set<string>;
  },
): Promise<Array<{ url: string; title: string }>> {
  if (isRemote(db)) return remote('watch.recordWatchHits', args);
  const fresh: Array<{ url: string; title: string }> = [];
  for (const h of args.hits) {
    if (args.seen.has(h.url)) {
      await db.query(
        'update watch_hit set last_seen_at = now() where topic_id = $1 and url = $2',
        [args.topicId, h.url],
      );
      continue;
    }
    await db.query(
      `insert into watch_hit (user_id, topic_id, url, title)
       values ($1, $2, $3, $4)
       on conflict (topic_id, url) do nothing`,
      [args.userId, args.topicId, h.url, h.title],
    );
    fresh.push(h);
  }
  return fresh;
}

export async function touchWatchTopic(
  db: DbClient,
  args: { topicId: string; summary: string },
): Promise<void> {
  if (isRemote(db)) return remote('watch.touchWatchTopic', args);
  await db.query(
    'update watch_topic set last_checked_at = now(), last_summary = $2 where id = $1',
    [args.topicId, args.summary.slice(0, 500)],
  );
}
