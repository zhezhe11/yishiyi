/**
 * 013 · 把跨域结论落成真实数据
 *
 * 两件事：
 *   ① entity_link 多一种关系 —— 书的作者（authored_by）
 *   ② 新增 correlation —— 对比台算出来的相关性存档
 *
 * 为什么相关性要落库：此前它只是「算一次、看一眼」的临时结果，
 * 关掉就没了。存下来之后，「状态 ↔ 健身」不再是一句概念，
 * 而是一行带 r、滞后、样本量的记录，可以回看、可以比较。
 */

export const up = /* sql */ `
alter table entity_link drop constraint if exists entity_link_rel_check;
alter table entity_link add constraint entity_link_rel_check
  check (rel in ('evidence','works_at','studied_at','mentor','located_in','related','authored_by'));

create table correlation (
  user_id      uuid not null references app_user(id) on delete cascade,
  -- 两个指标键，例如 sport.duration_min / state.mood
  metric_a     text not null,
  metric_b     text not null,
  lag_days     int  not null default 0,
  -- Pearson 系数
  r            real not null,
  -- 参与计算的天数
  n            int  not null,
  computed_at  timestamptz not null default now(),
  primary key (user_id, metric_a, metric_b, lag_days)
);

create index correlation_user_idx on correlation (user_id, computed_at desc);
`;