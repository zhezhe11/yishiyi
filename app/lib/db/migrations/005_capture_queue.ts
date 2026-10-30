/**
 * 005 · 待确认队列
 *
 * 解析失败或域名无法确定的叙述，**永不静默丢弃**（§5.5 第 5 级）。
 * 原文存这里，等用户手动归类。
 *
 * 为什么单独一张表而不是塞进 record：
 * record 必须有 domain/kind，而未解析的文本恰恰不知道这两个值。
 * 硬塞进去会让 domain 出现脏值，污染按域统计与图表。
 */

export const up = /* sql */ `
create table capture_queue (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references app_user(id) on delete cascade,
  -- 原文（只在本地保留，不外发）
  text               text not null,
  -- 为什么进队列：no_text_capability | parse_failed | unknown_domain | no_records
  reason             text not null,
  -- 给用户看的补充说明（不含原文）
  detail             text,
  degrade_level      text,
  provider_name      text,
  -- 用户归类后指向生成的那条记录
  resolved_record_id uuid references record(id) on delete set null,
  created_at         timestamptz not null default now(),
  resolved_at        timestamptz
);
create index capture_queue_user_idx on capture_queue (user_id, resolved_at, created_at desc);

-- 队列要能跨设备同步：手机上记的、电脑上处理
alter table sync_change drop constraint if exists sync_change_tbl_check;
alter table sync_change add constraint sync_change_tbl_check check (tbl in (
  'record','entity','entity_alias','entity_link','metric_value',
  'stage','milestone','goal','habit','habit_log','state_log',
  'workout','provider_config','redact_term','capture_queue'
));
`;