/**
 * 022 · 导图与笔记挂到「对象」上
 *
 * 原来 book_map / book_note 只服务书本，键是 book_key。
 * 技能也要有自己的导图和笔记，所以加一列 kind 区分对象类型，
 * book_key 一词复用为「对象键」：书是 书名::作者，技能是技能名。
 *
 * 不新建表：两者结构完全一样，分开只会让导图那套代码抄两遍。
 */

export const up = /* sql */ `
alter table book_map  add column kind text not null default 'book'
  check (kind in ('book','skill'));
alter table book_note add column kind text not null default 'book'
  check (kind in ('book','skill'));

create index book_map_kind_idx  on book_map (user_id, kind, book_key);
create index book_note_kind_idx on book_note (user_id, kind, book_key);
`;
