/**
 * 031 · 删掉联网搜索配置表
 *
 * 检索改成平台直连（B 站 + Hacker News + GitHub），不再需要第三方搜索服务
 * 的 Key。表里只剩旧版本留下的密文与配置，删掉即彻底清除。
 */

export const up = /* sql */ `
drop table if exists search_config;
`;
