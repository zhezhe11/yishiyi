/**
 * 域相关的公共类型。
 *
 * 这是契约层的叶子模块，不依赖任何其他契约。
 * 被 lib/sensitivity/types.ts、lib/llm/schemas/envelope.ts 引用。
 *
 * 依据：《人类成长助手-需求与方案.md》§2 十域、§14.2 实体模型、§16.1 解析信封
 */

/** 十二个数据域（在 §2 十域基础上，按 UI 设计稿新增 body / trend） */
export type Domain =
  | 'state'    // 状态：情绪 / 睡眠 / 精力
  | 'body'     // 身体：体重 / 体脂 / 静息心率（设计稿的「体重追踪」）
  | 'sport'    // 运动：训练 / 大事件
  | 'stage'    // 成长轨迹：学业 / 职业双轨
  | 'skill'    // 技能集（含学习记录）
  | 'geo'      // 地理：到访 / 居住
  | 'reading'  // 阅读
  | 'finance'  // 财务
  | 'social'   // 人际与关键事件
  | 'goal'     // 目标与习惯
  | 'work'     // 作品与输出
  | 'trend';   // 未来趋势（设计稿的「未来趋势」视图）

/** 实体类型，对应 entity.type 列 */
export type EntityType =
  | 'skill'
  | 'book'
  | 'person'
  | 'place'
  | 'project'
  | 'company'
  | 'school'
  /** 日记里用 [[词]] 建的关键词 —— 没有所属板块 */
  | 'topic';

/**
 * 各域允许的 kind 取值。
 *
 * 解析结果里的 `kind` 必须落在这个表内 —— 不在表内的 kind 视为模型臆造，
 * 落库前会被拒绝（§16.4 的 schema 校验步骤）。
 */
export const DOMAIN_KINDS: Record<Domain, readonly string[]> = {
  state: ['mood', 'sleep', 'energy'],
  body: ['weight', 'bodyfat', 'resting_hr'],
  sport: ['run', 'lift', 'swim', 'cycle', 'walk', 'other'],
  stage: ['stage', 'milestone'],
  skill: ['skill_practice', 'skill_level'],
  geo: ['visit', 'residence'],
  reading: ['book_read', 'book_note'],
  finance: ['income', 'expense', 'invest'],
  social: ['meet', 'event', 'review'],
  goal: ['goal', 'habit_checkin'],
  work: ['publish', 'talk', 'cert', 'course', 'project'],
  trend: ['observation', 'signal'],
};

/** 判断一个 kind 是否属于该域 */
export function isKindOf(domain: Domain, kind: string): boolean {
  return DOMAIN_KINDS[domain].includes(kind);
}

/** 成长轨迹的轨道 */
export type StageTrack = 'student' | 'career';

/** 解析意图 */
export type ParseIntent =
  | 'record'   // 记录一条数据
  | 'query'    // 提问
  | 'plan'     // 描述一个目标或计划
  | 'meta';    // 元信息（闲聊、问功能）
