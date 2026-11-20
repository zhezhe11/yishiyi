/**
 * 019 · 日报收藏
 *
 * 收藏不是学习记录 —— 它只是「这篇我要留着」。所以单独存在 feed_item 上，
 * 不进 record，也不进时间轴。想要沉淀成学习记录时再手动走记录流程。
 *
 * starred_at 让收藏列表能按「什么时候收的」排序；note 是随手记的一句心得。
 */

export const up = /* sql */ `
alter table feed_item add column starred_at timestamptz;
alter table feed_item add column note text;
create index feed_item_starred_idx on feed_item (user_id, starred_at desc)
  where starred = true;
`;
