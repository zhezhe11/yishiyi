/**
 * 015 · 学习导图
 *
 * 学习页那张导图原来是从记录推导出来的只读图。现在换成和书本一样的可编辑画布，
 * 就得有个地方存 —— 一个人的学习结构只有一张，所以主键直接是 user_id。
 *
 * 推导仍然保留：「从记录生成」把 topicPath 拼成树塞进编辑器，之后就是用户自己的
 * 东西了。两者不互相覆盖 —— 存过的优先，生成是显式动作。
 */

export const up = /* sql */ `
create table learning_map (
  user_id     uuid primary key references app_user(id) on delete cascade,
  root        jsonb not null,
  updated_at  timestamptz not null default now()
);
`;