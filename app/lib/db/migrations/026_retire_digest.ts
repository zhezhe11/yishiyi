/**
 * 026 · 退役日报的订阅源与版面
 *
 * 智能 AI 改成提问时实时联网，不再需要「订阅源 → 条目 → 版面」这条流水线。
 *
 * 这里只改名、不删表：本地库没有自动备份，直接 drop 会把用户已有的
 * 领域、收藏、版面一起清空。改名后代码不再读写它们，等确认没人需要，
 * 再由后续迁移真正删除。
 *
 * search_config 保留 —— 联网搜索还要用它。
 */

export const up = /* sql */ `
alter table if exists interest  rename to legacy_interest;
alter table if exists feed      rename to legacy_feed;
alter table if exists feed_item rename to legacy_feed_item;
alter table if exists edition   rename to legacy_edition;
`;
