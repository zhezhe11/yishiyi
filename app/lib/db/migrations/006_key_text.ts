/**
 * 006 · 接入点密钥改为文本（base64 密文）
 *
 * 原来是 bytea，但同一个 SQL 要跑在浏览器 PGlite 和服务端 Postgres 上，
 * 两边对二进制参数的绑定行为不完全一致。改成 base64 文本最省事，
 * 而且导出数据时也能直接看到密文。
 */

export const up = /* sql */ `
alter table provider_config
  alter column api_key_enc type text
  using case when api_key_enc is null then null else encode(api_key_enc, 'base64') end;
`;