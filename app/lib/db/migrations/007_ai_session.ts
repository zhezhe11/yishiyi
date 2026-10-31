/**
 * 007 · AI 会话
 *
 * 之前 AI 助手的对话只存在 React state 里，切走就没了。
 * 这张表让会话可以留存、回看、删除。
 */

export const up = /* sql */ `
create table ai_session (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  title       text not null default '新对话',
  -- 消息体量很小（一次对话几十条），整段存 jsonb 比拆表简单得多
  messages    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index ai_session_user_idx on ai_session (user_id, updated_at desc);

-- 会话也要能跨设备同步
alter table sync_change drop constraint if exists sync_change_tbl_check;
alter table sync_change add constraint sync_change_tbl_check check (tbl in (
  'record','entity','entity_alias','entity_link','metric_value',
  'stage','milestone','goal','habit','habit_log','state_log',
  'workout','provider_config','redact_term','capture_queue','ai_session'
));
`;