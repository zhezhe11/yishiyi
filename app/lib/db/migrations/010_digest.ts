/**
 * 010 · 日报：兴趣领域、订阅源、抓回来的条目
 *
 * 日报 = 按兴趣领域给你每天一份学习内容（文章、视频、播客）。
 * 领域是用户自己定的；源用 RSS —— 博客、YouTube 频道、播客都有 RSS。
 */

export const up = /* sql */ `
-- ── 兴趣领域 ────────────────────────────────────────────────────
create table interest (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  name        text not null,
  -- 关键词：用于检索与后续扩展
  keywords    jsonb not null default '[]'::jsonb,
  -- 圆点色，跟 DOMAIN_META 一个路子
  dot         text,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index interest_user_idx on interest (user_id, position, created_at);

-- ── 订阅源 ──────────────────────────────────────────────────────
create table feed (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  interest_id   uuid not null references interest(id) on delete cascade,
  title         text not null,
  url           text not null,
  kind          text not null default 'rss',
  -- 记住上次用哪个取数通道取成功了，下次直接用它
  via           text,
  last_fetched_at timestamptz,
  last_error    text,
  created_at    timestamptz not null default now()
);
create index feed_interest_idx on feed (interest_id, created_at);

-- ── 条目 ────────────────────────────────────────────────────────
create table feed_item (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  feed_id       uuid not null references feed(id) on delete cascade,
  -- 源自己的唯一标识，用来去重
  guid          text not null,
  title         text not null,
  link          text not null,
  summary       text,
  author        text,
  published_at  timestamptz,
  -- 第一次出现在日报里的时间 —— 用它判断「今天的新内容」
  first_seen_at timestamptz not null default now(),
  read_at       timestamptz,
  starred       boolean not null default false,
  unique (feed_id, guid)
);
create index feed_item_new_idx on feed_item (user_id, first_seen_at desc);
create index feed_item_unread_idx on feed_item (user_id, read_at, published_at desc);
`;