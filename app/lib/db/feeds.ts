/**
 * 日报的数据读写 —— 兴趣领域、订阅源、条目。
 */

import type { DbClient } from './client';
import { recordChange } from './changes';
import type { RawItem } from '@/lib/feeds/parse';

export interface InterestRow {
  id: string;
  user_id: string;
  name: string;
  keywords: string[];
  dot: string | null;
  position: number;
  created_at: string;
}

export interface FeedRow {
  id: string;
  user_id: string;
  interest_id: string;
  title: string;
  url: string;
  kind: string;
  via: string | null;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface FeedItemRow {
  id: string;
  user_id: string;
  feed_id: string;
  guid: string;
  title: string;
  link: string;
  summary: string | null;
  author: string | null;
  published_at: string | null;
  first_seen_at: string;
  read_at: string | null;
  starred: boolean;
  /** 收藏时间 —— 收藏列表按它排序 */
  starred_at: string | null;
  /** 随手记的一句心得 */
  note: string | null;
  /** AI 精选：推荐度 0–1 与一句导读；没跑过为 null */
  ai_score: number | null;
  ai_reason: string | null;
  ai_ranked_at: string | null;
}

/* ── 领域 ─────────────────────────────────────────────────────── */

export async function listInterests(
  db: DbClient,
  args: { userId: string },
): Promise<InterestRow[]> {
  const rows = await db.query<{
    id: string;
    user_id: string;
    name: string;
    keywords: unknown;
    dot: string | null;
    position: number;
    created_at: string;
  }>(
    `select id, user_id, name, keywords, dot, position, created_at
       from interest
      where user_id = $1
      order by position, created_at`,
    [args.userId],
  );

  return rows.map((r) => ({
    ...r,
    keywords: Array.isArray(r.keywords) ? (r.keywords as string[]) : [],
  }));
}

export async function addInterest(
  db: DbClient,
  args: {
    userId: string;
    name: string;
    keywords?: string[];
    dot?: string | null;
  },
): Promise<{ id: string }> {
  const rows = await db.query<{ id: string }>(
    `insert into interest (user_id, name, keywords, dot, position)
     values ($1, $2, $3::jsonb, $4,
             coalesce((select max(position) + 1 from interest where user_id = $1), 0))
     returning id`,
    [
      args.userId,
      args.name.trim(),
      JSON.stringify(args.keywords ?? []),
      args.dot ?? null,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('领域创建失败');

  await recordChange(db, {
    userId: args.userId,
    tbl: 'interest',
    rowId: id,
    op: 'upsert',
    fields: { name: args.name.trim(), keywords: args.keywords ?? [], dot: args.dot ?? null },
  });
  return { id };
}

export async function updateInterest(
  db: DbClient,
  args: {
    userId: string;
    id: string;
    name?: string;
    keywords?: string[];
    dot?: string | null;
  },
): Promise<void> {
  await db.query(
    `update interest
        set name = coalesce($3, name),
            keywords = coalesce($4::jsonb, keywords),
            dot = coalesce($5, dot)
      where user_id = $1 and id = $2`,
    [
      args.userId,
      args.id,
      args.name?.trim() ?? null,
      args.keywords ? JSON.stringify(args.keywords) : null,
      args.dot ?? null,
    ],
  );

  const fields: Record<string, unknown> = {};
  if (args.name !== undefined) fields.name = args.name.trim();
  if (args.keywords !== undefined) fields.keywords = args.keywords;
  if (args.dot !== undefined) fields.dot = args.dot;
  await recordChange(db, {
    userId: args.userId,
    tbl: 'interest',
    rowId: args.id,
    op: 'upsert',
    fields,
  });
}

export async function deleteInterest(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query('delete from interest where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'interest',
    rowId: args.id,
    op: 'delete',
  });
}

/* ── 订阅源 ───────────────────────────────────────────────────── */

export async function listFeeds(
  db: DbClient,
  args: { userId: string },
): Promise<FeedRow[]> {
  return db.query<FeedRow>(
    `select id, user_id, interest_id, title, url, kind, via,
            last_fetched_at, last_error, created_at
       from feed
      where user_id = $1
      order by created_at`,
    [args.userId],
  );
}

export async function addFeed(
  db: DbClient,
  args: { userId: string; interestId: string; title: string; url: string },
): Promise<{ id: string }> {
  const rows = await db.query<{ id: string }>(
    `insert into feed (user_id, interest_id, title, url)
     values ($1, $2, $3, $4)
     returning id`,
    [args.userId, args.interestId, args.title.trim(), args.url.trim()],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('订阅源添加失败');

  await recordChange(db, {
    userId: args.userId,
    tbl: 'feed',
    rowId: id,
    op: 'upsert',
    fields: {
      interest_id: args.interestId,
      title: args.title.trim(),
      url: args.url.trim(),
    },
  });
  return { id };
}

export async function deleteFeed(
  db: DbClient,
  args: { userId: string; id: string },
): Promise<void> {
  await db.query('delete from feed where user_id = $1 and id = $2', [
    args.userId,
    args.id,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'feed',
    rowId: args.id,
    op: 'delete',
  });
}

export async function markFeedFetched(
  db: DbClient,
  args: { userId: string; id: string; via?: string | null; error?: string | null },
): Promise<void> {
  await db.query(
    `update feed
        set last_fetched_at = now(),
            via = coalesce($3, via),
            last_error = $4
      where user_id = $1 and id = $2`,
    [args.userId, args.id, args.via ?? null, args.error ?? null],
  );
}

/* ── 条目 ─────────────────────────────────────────────────────── */

export async function saveItems(
  db: DbClient,
  args: { userId: string; feedId: string; items: RawItem[] },
): Promise<number> {
  let added = 0;
  for (const it of args.items) {
    const guid = it.guid || it.link || it.title;
    if (!guid) continue;
    const rows = await db.query<{ id: string }>(
      `insert into feed_item
         (user_id, feed_id, guid, title, link, summary, author, published_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (feed_id, guid) do nothing
       returning id`,
      [
        args.userId,
        args.feedId,
        guid,
        it.title,
        it.link,
        it.summary || null,
        it.author,
        it.publishedAt ? new Date(it.publishedAt).toISOString() : null,
      ],
    );
    if (rows.length > 0) {
      added += 1;
      await recordChange(db, {
        userId: args.userId,
        tbl: 'feed_item',
        rowId: rows[0].id,
        op: 'upsert',
        fields: {
          feed_id: args.feedId,
          guid,
          title: it.title,
          link: it.link,
          summary: it.summary || null,
          author: it.author,
          published_at: it.publishedAt ? new Date(it.publishedAt).toISOString() : null,
        },
      });
    }
  }
  return added;
}

export async function listItems(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<FeedItemRow[]> {
  return db.query<FeedItemRow>(
    `select id, user_id, feed_id, guid, title, link, summary, author,
            published_at, first_seen_at, read_at, starred, starred_at, note,
            ai_score, ai_reason, ai_ranked_at
       from feed_item
      where user_id = $1
      order by coalesce(published_at, first_seen_at) desc
      limit $2`,
    [args.userId, args.limit ?? 200],
  );
}

export async function markRead(
  db: DbClient,
  args: { userId: string; id: string; read: boolean },
): Promise<void> {
  await db.query(
    `update feed_item
        set read_at = case when $3 then now() else null end
      where user_id = $1 and id = $2`,
    [args.userId, args.id, args.read],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'feed_item',
    rowId: args.id,
    op: 'upsert',
    fields: { read_at: args.read ? new Date().toISOString() : null },
  });
}

export async function setStarred(
  db: DbClient,
  args: { userId: string; id: string; starred: boolean },
): Promise<void> {
  await db.query(
    `update feed_item
        set starred = $3,
            starred_at = case when $3 then coalesce(starred_at, now()) else null end
      where user_id = $1 and id = $2`,
    [args.userId, args.id, args.starred],
  );

  await recordChange(db, {
    userId: args.userId,
    tbl: 'feed_item',
    rowId: args.id,
    op: 'upsert',
    fields: { starred: args.starred },
  });
}

/** 收藏时随手记一句心得 */
export async function setItemNote(
  db: DbClient,
  args: { userId: string; id: string; note: string },
): Promise<void> {
  await db.query('update feed_item set note = $3 where user_id = $1 and id = $2', [
    args.userId,
    args.id,
    args.note.trim() || null,
  ]);

  await recordChange(db, {
    userId: args.userId,
    tbl: 'feed_item',
    rowId: args.id,
    op: 'upsert',
    fields: { note: args.note.trim() || null },
  });
}

export interface StarredItem extends FeedItemRow {
  feed_title: string;
  interest_id: string;
  interest_name: string;
  interest_dot: string | null;
}

/**
 * 收藏列表 —— 日报里单独的一处，不混进学习记录。
 * 带上领域名与颜色，界面上不用再查一遍。
 */
export async function listStarred(
  db: DbClient,
  args: { userId: string; limit?: number },
): Promise<StarredItem[]> {
  return db.query<StarredItem>(
    `select i.id, i.user_id, i.feed_id, i.guid, i.title, i.link, i.summary, i.author,
            i.published_at, i.first_seen_at, i.read_at, i.starred, i.starred_at, i.note,
            i.ai_score, i.ai_reason, i.ai_ranked_at,
            f.title as feed_title,
            f.interest_id,
            it.name as interest_name,
            it.dot  as interest_dot
       from feed_item i
       join feed f     on f.id = i.feed_id
       join interest it on it.id = f.interest_id
      where i.user_id = $1 and i.starred = true
      order by coalesce(i.starred_at, i.first_seen_at) desc
      limit $2`,
    [args.userId, args.limit ?? 200],
  );
}

/**
 * 写入 AI 精选结果。
 * 只更新传进来的条目 —— 没参与本次评分的保持原样，不会被打回未精选。
 */
export async function saveRanking(
  db: DbClient,
  args: { userId: string; ranked: Array<{ id: string; score: number; reason: string }> },
): Promise<number> {
  let n = 0;
  for (const r of args.ranked) {
    const rows = await db.query<{ id: string }>(
      `update feed_item
          set ai_score = $3, ai_reason = $4, ai_ranked_at = now()
        where user_id = $1 and id = $2
        returning id`,
      [args.userId, r.id, r.score, r.reason || null],
    );
    n += rows.length;
  }
  return n;
}
