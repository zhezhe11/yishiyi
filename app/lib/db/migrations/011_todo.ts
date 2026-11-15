/**
 * 011 · 待办
 *
 * 待办和记录是两套东西 —— 待办是「打算做的事」，记录是「已经发生的事」。
 * 所以单独一张表，而不是硬塞进 record。
 *
 * 但两者要互通：一件待办完成时会写一条记录（goal / habit_checkin），
 * 于是它出现在时间轴、指标与相关性分析里。撤销完成时把那条记录软删掉。
 * `record_id` 就是这条纽带。
 */

export const up = /* sql */ `
create table todo (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  title       text not null,
  note        text,
  due_at      timestamptz,
  done_at     timestamptz,
  -- 完成时写出的那条记录；撤销完成时软删它并清空这里
  record_id   uuid references record(id) on delete set null,
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index todo_user_idx on todo (user_id, done_at, position, created_at);
create index todo_open_idx on todo (user_id, done_at) where done_at is null;
`;