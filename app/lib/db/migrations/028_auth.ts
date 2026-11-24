/**
 * 028 · 账号与会话
 *
 * 从「浏览器里一个人」变成「服务器上多个人」需要三样东西：
 * 密码怎么存、登录状态怎么维持、暴力破解怎么防。
 *
 * 密码用 scrypt（Node 内置，不引 bcrypt）：每个用户独立盐，
 * 存 `salt:hash` 的十六进制；校验时用 timingSafeEqual。
 */

export const up = /* sql */ `
alter table app_user add column if not exists password_hash text;
alter table app_user add column if not exists password_salt text;
alter table app_user add column if not exists email_verified_at timestamptz;

-- 登录态：只存 token 的哈希，库被拖走也拿不到可用的 token
create table if not exists session (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  token_hash  text not null unique,
  user_agent  text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists session_user_idx on session (user_id, expires_at desc);

-- 登录尝试：用来限速，只留最近一段时间的就够
create table if not exists login_attempt (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  ip          text,
  ok          boolean not null,
  created_at  timestamptz not null default now()
);
create index if not exists login_attempt_email_idx on login_attempt (email, created_at desc);
`;
