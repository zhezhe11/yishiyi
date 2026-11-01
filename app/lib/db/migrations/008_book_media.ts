/**
 * 008 · 旅程照片、书本笔记与思维导图
 *
 * 照片存 data URL 文本而不是 bytea：浏览器里直接塞给 <img src>，
 * 不用在 Blob / ObjectURL 之间来回转，也不用管内存回收。
 * 代价是 base64 的 33% 膨胀 —— 上传前统一压到 1600px / JPEG 0.82，
 * 一张两三兆的相机原图会落到 200～400KB。
 */

export const up = /* sql */ `
-- ── 旅程照片：挂在 geo 记录上 ───────────────────────────────────
create table trip_photo (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  record_id   uuid not null references record(id) on delete cascade,
  name        text not null default '',
  mime        text not null default 'image/jpeg',
  data        text not null,
  width       int,
  height      int,
  bytes       int,
  caption     text,
  created_at  timestamptz not null default now()
);
create index trip_photo_record_idx on trip_photo (record_id, created_at);
create index trip_photo_user_idx   on trip_photo (user_id);

-- ── 书本笔记：按「书名 + 作者」挂，不挂 record ───────────────────
-- 同一本书可能有想读/在读/读完多条记录，笔记应该跟着书走而不是跟着某一条记录走
create table book_note (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  book_key    text not null,
  body        text not null,
  page        int,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index book_note_key_idx on book_note (user_id, book_key, created_at desc);

-- ── 书本思维导图：一本书一张 ────────────────────────────────────
create table book_map (
  user_id     uuid not null references app_user(id) on delete cascade,
  book_key    text not null,
  root        jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (user_id, book_key)
);

/*
 * 笔记与导图是纯文本，可以进字段级变更日志。
 * 照片不进 —— 二进制塞进 sync_change 会把日志撑爆，将来同步照片
 * 应该走对象存储 + 单独的引用表，而不是混在字段 delta 里。
 */
alter table sync_change drop constraint if exists sync_change_tbl_check;
alter table sync_change add constraint sync_change_tbl_check check (tbl in (
  'record','entity','entity_alias','entity_link','metric_value',
  'stage','milestone','goal','habit','habit_log','state_log',
  'workout','provider_config','redact_term','capture_queue','ai_session',
  'book_note','book_map'
));
`;