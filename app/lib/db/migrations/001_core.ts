/**
 * 001 · 核心数据模型
 *
 * app_user / record / entity / metric_value + 各域提升表。
 * 依据：《人类成长助手-需求与方案.md》§14.2–§14.6
 */

export const up = /* sql */ `
-- ── 用户 ────────────────────────────────────────────────────────
create table app_user (
  id            uuid primary key default gen_random_uuid(),
  email         text unique,
  display_name  text,
  -- 身份决定"成长轨迹"域的字段：学生轨 / 职场轨（§1）
  track         text check (track in ('student','career')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── 统一记录主表：所有域的记录都是它的一行 ──────────────────────
create table record (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  domain        text not null,
  kind          text not null,
  occurred_at   timestamptz not null,
  ended_at      timestamptz,
  -- 原始时区，跨时区旅行必需
  tz            text,
  title         text,
  -- 自由文本；将来喂 AI 的原料
  note          text,
  payload       jsonb not null default '{}'::jsonb,
  -- 抽取置信度；<1 表示模型自己不确定
  confidence    real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  needs_review  boolean not null default false,
  -- 标记后不参与任何 LLM 调用
  private       boolean not null default false,
  -- 落库时算好的敏感度快照（§25.1）；发送时直接读快照，不重算
  sensitivity   text not null default 'S4'
                 check (sensitivity in ('S0','S1','S2','S3','S4')),
  sensitivity_policy_version text,
  -- 命中的规则名与计数，不含内容（§25.6）
  sensitivity_reasons jsonb not null default '[]'::jsonb,
  -- 外发档位快照（§22.2）
  send_mode     text not null default 'none'
                 check (send_mode in ('aggregate','numbers','masked','none')),
  source        text not null default 'manual'
                 check (source in ('manual','paste','import','voice','ai')),
  source_ref    jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create index record_user_time_idx  on record (user_id, occurred_at desc);
create index record_user_domain_idx on record (user_id, domain, occurred_at desc);
create index record_kind_idx        on record (user_id, kind);
create index record_payload_gin     on record using gin (payload);
-- 待确认队列的查询路径
create index record_pending_idx     on record (user_id, needs_review)
  where needs_review and deleted_at is null;

-- ── 实体：技能/书/人/城市/项目/公司/学校 统一建模 ────────────────
create table entity (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  type        text not null
              check (type in ('skill','book','person','place','project','company','school')),
  name        text not null,
  attrs       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index entity_user_type_idx on entity (user_id, type);
-- 同名实体跨设备去重靠应用层的 uuidv5（§28.6），这里只做查询加速
create index entity_user_name_idx on entity (user_id, lower(name));

create table entity_alias (
  entity_id  uuid not null references entity(id) on delete cascade,
  alias      text not null,
  primary key (entity_id, alias)
);
create index entity_alias_alias_idx on entity_alias (alias);

create table entity_link (
  from_id      uuid not null references entity(id) on delete cascade,
  to_id        uuid not null references entity(id) on delete cascade,
  rel          text not null
                check (rel in ('evidence','works_at','studied_at','mentor','located_in','related')),
  weight       real not null default 1,
  occurred_at  timestamptz,
  primary key (from_id, to_id, rel)
);
create index entity_link_rel_idx   on entity_link (rel);
create index entity_link_to_idx    on entity_link (to_id);

-- ── 统一指标表：L2 跨域相关性的地基（§14.3）─────────────────────
-- 所有域的"可量化维度"都往这里再写一份，于是睡眠、情绪、训练量、
-- 支出、熟练度变成同构的时间序列，跨域相关性分析直接在这张表上跑。
create table metric_value (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references app_user(id) on delete cascade,
  metric_key   text not null,
  occurred_at  timestamptz not null,
  value        double precision not null,
  unit         text,
  record_id    uuid references record(id) on delete set null,
  unique (user_id, metric_key, occurred_at, record_id)
);
create index metric_series_idx on metric_value (user_id, metric_key, occurred_at);
create index metric_time_idx   on metric_value (user_id, occurred_at);

-- ── 状态域：查询极频繁，独立成表 ────────────────────────────────
create table state_log (
  record_id      uuid primary key references record(id) on delete cascade,
  mood           smallint check (mood between 1 and 5),
  sleep_hours    real,
  sleep_quality  smallint check (sleep_quality between 1 and 5),
  energy         smallint check (energy between 1 and 5),
  stress         smallint check (stress between 1 and 5)
);

-- ── 运动域 ─────────────────────────────────────────────────────
create table workout (
  record_id   uuid primary key references record(id) on delete cascade,
  sport       text not null,
  duration_s  integer,
  distance_m  real,
  sets        jsonb,
  volume      real,
  rpe         real,
  is_pb       boolean not null default false
);
create index workout_sport_idx on workout (sport);

-- ── 成长轨迹：阶段是核心实体 ────────────────────────────────────
create table stage (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  track       text not null check (track in ('student','career')),
  title       text not null,
  start_date  date not null,
  end_date    date,
  summary     text,
  is_current  boolean not null default false
);
create index stage_user_idx on stage (user_id, start_date desc);

-- ── 大事件 ─────────────────────────────────────────────────────
create table milestone (
  record_id  uuid primary key references record(id) on delete cascade,
  kind       text not null,
  magnitude  real,
  detail     text
);

-- ── 目标与习惯 ─────────────────────────────────────────────────
create table goal (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  title       text not null,
  metric_key  text,
  target      real,
  due_date    date,
  status      text not null default 'active'
              check (status in ('active','done','dropped','paused')),
  created_at  timestamptz not null default now()
);
create index goal_user_idx on goal (user_id, status);

create table habit (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  name        text not null,
  metric_key  text,
  cadence     text not null default 'daily',
  created_at  timestamptz not null default now()
);

create table habit_log (
  habit_id     uuid not null references habit(id) on delete cascade,
  occurred_at  timestamptz not null,
  value        real,
  primary key (habit_id, occurred_at)
);
`;
