/**
 * 025 · 日报版面
 *
 * 一份版面存整块 JSON：栏目、条目、评估、预测都在里面。
 * 拆表没有意义 —— 版面是一次生成的产物，只会整份读、整份写。
 *
 * source 用来区分两层：技能产出的 'skill' 优先于应用内快报 'quick'，
 * 同一天两者都存在时，界面显示技能版。
 */

export const up = /* sql */ `
create table edition (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  date        date not null,
  issue       text not null default '',
  source      text not null default 'skill' check (source in ('skill','quick')),
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, date, source)
);
create index edition_user_date_idx on edition (user_id, date desc);
`;
