/**
 * 017 · 日记，以及「关键词」这种实体
 *
 * 关联页下面可以直接写日记。日记不是某个域的记录 —— 它是一段自由文字，
 * 价值在于它提到了什么：写到已有的地点、书、人会自动连上；用 [[词]] 可以
 * 新建一个节点。这些连接进关系网，和记录抽出来的实体在同一张图里。
 *
 * 为什么新增 topic 类型：[[专注力]] 这种词不是地点、书或人，原来的七种类型
 * 装不下。它没有所属板块，点开就看哪些日记提到了它。
 */

export const up = /* sql */ `
alter table entity drop constraint if exists entity_type_check;
alter table entity add constraint entity_type_check
  check (type in ('skill','book','person','place','project','company','school','topic'));

create table journal (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  body        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index journal_user_idx on journal (user_id, created_at desc);

create table journal_entity (
  journal_id  uuid not null references journal(id) on delete cascade,
  entity_id   uuid not null references entity(id) on delete cascade,
  primary key (journal_id, entity_id)
);
create index journal_entity_entity_idx on journal_entity (entity_id);
`;
