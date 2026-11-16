/**
 * 014 · 笔记挂到导图节点上
 *
 * 上面是导图、下面是笔记，两块之前各写各的。现在一条笔记可以指到某个节点：
 * 选中节点写笔记，笔记上会带节点名；点笔记上的节点名，导图会选中它。
 *
 * 用节点名而不是路径：路径会随导图的增删拖拽变化，名字相对稳定。
 * 代价是节点改名后这条关联会断 —— 断就断了，笔记本身不受影响。
 */

export const up = /* sql */ `
alter table book_note add column node_name text;
create index book_note_node_idx on book_note (user_id, book_key, node_name);
`;