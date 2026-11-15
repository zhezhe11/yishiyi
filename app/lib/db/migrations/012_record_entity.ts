/**
 * 012 · 记录与实体之间的边
 *
 * `entity_link` 连的是实体与实体（技能→作品=证据、人→公司=就职）。
 * 这条边缺了另一半：**哪条记录提到了哪个实体**。
 *
 * 有了它才有反链 —— 点开「泉州」，能看到所有和它有关的记录；
 * 点开一条记录，能看到它牵涉哪几个人、哪几本书、哪几座城。
 */

export const up = /* sql */ `
create table record_entity (
  record_id   uuid not null references record(id) on delete cascade,
  entity_id   uuid not null references entity(id) on delete cascade,
  -- 怎么提到的：place / person / author / book / topic / org / project
  role        text not null,
  created_at  timestamptz not null default now(),
  primary key (record_id, entity_id, role)
);

create index record_entity_entity_idx on record_entity (entity_id, record_id);
create index record_entity_record_idx on record_entity (record_id);

/*
 * 标记「这条记录已经抽过实体」。
 * 没有它的话，回填时只能靠「没有边」来判断，而那些本来就不产实体的域
 * （状态、财务、趋势……）会永远被当成没抽过，每次启动都重扫一遍。
 */
alter table record add column entity_indexed_at timestamptz;
create index record_entity_pending_idx on record (user_id, entity_indexed_at)
  where entity_indexed_at is null;
`;