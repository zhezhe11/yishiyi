/**
 * 004 · 导入批次
 *
 * import_batch / import_row —— 导入的幂等依据与撤销依据（§29.6）。
 */

export const up = /* sql */ `
create table import_batch (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references app_user(id) on delete cascade,
  importer_id  text not null,
  source_name  text,
  file_name    text,
  -- 同一文件重复导入时用于判重
  file_hash    text,
  status       text not null default 'previewed'
               check (status in ('previewed','imported','partial','failed','reverted')),
  -- { total, imported, skipped, skippedBy: { '缺日期': 47 } }
  stats        jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  imported_at  timestamptz,
  reverted_at  timestamptz
);
create index import_batch_user_idx on import_batch (user_id, created_at desc);

-- 每条来源记录的映射：幂等靠 source_ref，撤销靠 record_id
create table import_row (
  batch_id    uuid not null references import_batch(id) on delete cascade,
  source_ref  text not null,
  record_id   uuid,
  status      text not null check (status in ('ok','skipped','error')),
  reason      text,
  primary key (batch_id, source_ref)
);
create index import_row_record_idx on import_row (record_id);
`;
