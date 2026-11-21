/**
 * 027 · 跟踪清单
 *
 * 用户说「跟踪：AI 编程工具」时记下来；以后每次检查，只把新出现的
 * 链接当作「新增」，其余按「无进展」处理。
 *
 * 只存 URL 与标题，不存正文 —— 正文每次都重新取，避免陈旧内容冒充更新。
 */

export const up = /* sql */ `
create table watch_topic (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references app_user(id) on delete cascade,
  topic           text not null,
  query           text not null,
  created_at      timestamptz not null default now(),
  last_checked_at timestamptz,
  last_summary    text,
  unique (user_id, topic)
);
create index watch_topic_user_idx on watch_topic (user_id, created_at desc);

create table watch_hit (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  topic_id      uuid not null references watch_topic(id) on delete cascade,
  url           text not null,
  title         text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (topic_id, url)
);
create index watch_hit_topic_idx on watch_hit (topic_id, last_seen_at desc);
`;
