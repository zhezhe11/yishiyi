/**
 * 003 · 同步
 *
 * sync_change（字段级变更日志）+ conflict（冲突待处理）。
 * 依据：《人类成长助手-需求与方案.md》§28.2、§28.5、§14.7
 */

export const up = /* sql */ `
-- ── 字段级变更日志 ──────────────────────────────────────────────
-- 为什么不用 BaaS 的整行同步：整行覆盖会让一端改备注时吃掉另一端改的敏感度。
-- fields 存的是增量（本次变更了哪几个字段），合并才有意义。
create table sync_change (
  seq          bigserial primary key,
  user_id      uuid not null references app_user(id) on delete cascade,
  tbl          text not null
                check (tbl in ('record','entity','entity_alias','entity_link','metric_value',
                               'stage','milestone','goal','habit','habit_log','state_log',
                               'workout','provider_config','redact_term')),
  row_id       uuid not null,
  op           text not null check (op in ('upsert','delete')),
  -- 仅本次变更的字段（字段级 delta）；record.payload 也拆到 key 级
  fields       jsonb not null default '{}'::jsonb,
  -- 混合逻辑时钟：{ ms, c, node }（§28.3）
  hlc          jsonb not null,
  device_id    text not null,
  created_at   timestamptz not null default now()
);
create index sync_change_user_seq_idx on sync_change (user_id, seq);
create index sync_change_row_idx      on sync_change (user_id, tbl, row_id);

-- ── 同步冲突待处理表 ────────────────────────────────────────────
-- 服务端不裁决冲突：字段级 LWW 由客户端在合并时确定性执行。
-- 这张表只记"值得人看"的冲突（被自动覆盖的两边都保留）。
create table conflict (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references app_user(id) on delete cascade,
  table_name   text not null,
  row_id       uuid not null,
  field        text,
  local        jsonb not null,
  remote       jsonb not null,
  -- 两端 HLC 相差在此秒数内才算实质冲突
  within_seconds integer not null default 5,
  resolved_at  timestamptz,
  created_at   timestamptz not null default now()
);
create index conflict_user_idx on conflict (user_id, resolved_at, created_at desc);
`;
