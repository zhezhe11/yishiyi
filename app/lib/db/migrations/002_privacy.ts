/**
 * 002 · 隐私与接入点
 *
 * provider_config / redact_term / llm_audit。
 * 依据：《人类成长助手-需求与方案.md》§14.5、§22、§25.7、§27.1
 */

export const up = /* sql */ `
-- ── 接入点：用户自带 Key，协议 / Base URL / 模型全部手填 ─────────
create table provider_config (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  name          text not null,
  protocol      text not null check (protocol in ('anthropic','openai')),
  base_url      text not null,
  -- 加密后落库；"仅本地"模式下为 null，Key 只存在于设备本地
  api_key_enc   bytea,
  headers       jsonb not null default '{}'::jsonb,
  -- { parse, analyze, deep, transcribe }，模型 ID 完全手填、原样发出、绝不校验
  models        jsonb not null default '{}'::jsonb,
  -- 信任等级（§22.6）与调用通道（§32.2）
  tier          text not null default 'semi'
                check (tier in ('trusted','semi','untrusted')),
  channel       text not null default 'proxy'
                check (channel in ('direct','proxy')),
  -- 能力探测结果与探测轨迹（§5.4、§33.2 ①）
  probe_result  jsonb,
  discovery     jsonb,
  timeout_ms    integer not null default 60000,
  max_retries   integer not null default 2,
  daily_token_budget integer,
  is_default    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index provider_config_user_idx on provider_config (user_id);

-- ── 用户自定义敏感词典（§25.7）──────────────────────────────────
create table redact_term (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  term        text not null,
  category    text not null
              check (category in ('person','org','loc','secret','custom')),
  -- strong 直接替换；weak 仅标记
  strength    text not null default 'strong'
              check (strength in ('strong','weak')),
  -- 可逆 = 占位符还原；不可逆 = 哈希
  reversible   boolean not null default true,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (user_id, term)
);

-- ── 审计日志 ───────────────────────────────────────────────────
-- 铁律：这张表没有 content / payload / prompt 字段。
-- masked_counts 只存类型与数量，绝不存值。
create table llm_audit (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references app_user(id) on delete cascade,
  at                timestamptz not null default now(),
  -- 一次操作产生的多次调用串起来（守卫 + 抽取 + 修订）
  session_id        text,
  purpose           text not null
                    check (purpose in ('parse','analyze','deep','probe','guard','review')),
  provider_id       uuid references provider_config(id) on delete set null,
  -- 快照而非外键引用：删掉接入点后历史记录仍可读
  provider_name     text not null,
  provider_tier     text not null
                    check (provider_tier in ('trusted','semi','untrusted')),
  mode              text not null
                    check (mode in ('aggregate','numbers','masked','full','none')),
  domain            text,
  record_count      integer not null default 0,
  entity_count      integer not null default 0,
  payload_bytes     integer not null default 0,
  input_tokens      integer,
  output_tokens     integer,
  latency_ms        integer,
  degrade_level     text
                    check (degrade_level in ('tool','json_schema','prompt','repair','review')),
  -- {PERSON:2, ORG:1, MONEY:3} —— 只有类型与数量
  masked_counts     jsonb not null default '{}'::jsonb,
  preview_confirmed boolean,
  error_code        text
);
create index llm_audit_user_at_idx      on llm_audit (user_id, at desc);
create index llm_audit_user_purpose_idx on llm_audit (user_id, purpose, at desc);
`;
