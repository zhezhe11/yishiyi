/**
 * 018 · 接入点的鉴权方式
 *
 * 第三方中转站大多只认 `Authorization: Bearer <key>`，而 Anthropic 官方要的是
 * `x-api-key`。以前只能二选一，正好挡住了半个中转站生态。
 */

export const up = /* sql */ `
alter table provider_config add column auth_style text not null default 'x-api-key'
  check (auth_style in ('x-api-key','bearer'));
`;
