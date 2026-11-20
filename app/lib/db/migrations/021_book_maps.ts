/**
 * 021 · 一本书可以有多张导图
 *
 * 原来 book_map 的主键是 (user_id, book_key)，一本书只能有一张。
 * 改成按 id 主键，同一本书下可以有「主线」「人物关系」「概念图」等多张。
 *
 * 笔记的节点关联跟着带上 map_id —— 不同导图里可能有同名节点，
 * 不带 map_id 就分不清这条笔记挂的是哪一张。
 */

export const up = /* sql */ `
alter table book_map add column id uuid not null default gen_random_uuid();
alter table book_map add column title text not null default '导图';
alter table book_map add column created_at timestamptz not null default now();

alter table book_map drop constraint if exists book_map_pkey;
alter table book_map add primary key (id);
create index book_map_book_idx on book_map (user_id, book_key, created_at);

alter table book_note add column map_id uuid references book_map(id) on delete set null;
create index book_note_map_idx on book_note (user_id, map_id);
`;
