/**
 * 023 · 变更日志的白名单补齐
 *
 * `sync_change.tbl` 的 check 约束最后一次更新是 008（书笔记/导图）。
 * 之后加的 todo、interest、feed、feed_item、record_entity、learning_map、
 * 相关性……全都不在里面 —— 往日志里写这些表会直接撞约束。
 *
 * 做多设备同步之前必须先补上，否则「补全变更日志」这一步根本跑不通。
 */

export const up = /* sql */ `
alter table sync_change drop constraint if exists sync_change_tbl_check;
alter table sync_change add constraint sync_change_tbl_check check (tbl in (
  'record','entity','entity_alias','entity_link','metric_value',
  'stage','milestone','goal','habit','habit_log','state_log',
  'workout','provider_config','redact_term','capture_queue','ai_session',
  'book_note','book_map','trip_photo',
  'interest','feed','feed_item',
  'todo','record_entity','correlation','learning_map',
  'journal','journal_entity'
));
`;