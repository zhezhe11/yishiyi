/**
 * 024 · 搜索服务配置
 *
 * 「AI 精选」要真的把新内容带进日报，就得能搜网页。浏览器里的应用自己搜不了，
 * 所以接一个搜索服务（Tavily / Brave / Serper），Key 由用户自己填 ——
 * 跟模型接入点一样是 BYOK，Key 加密后落库。
 */

export const up = /* sql */ `
create table search_config (
  user_id       uuid primary key references app_user(id) on delete cascade,
  provider      text not null check (provider in ('tavily','brave','serper')),
  -- 与 provider_config 一致：AES-GCM 加密后的文本
  api_key_enc   text,
  -- 每条查询取回几条
  max_results   int not null default 5,
  updated_at    timestamptz not null default now()
);
`;
