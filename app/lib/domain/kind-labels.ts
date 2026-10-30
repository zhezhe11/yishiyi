/**
 * 域内 kind → 中文名。
 *
 * kind 是数据库里的稳定标识（`run` / `skill_practice`），不能翻译；
 * 但界面上不该让用户看到英文 —— 这一层只做展示映射。
 */

import type { Domain } from './types';

const KIND_LABEL: Record<string, string> = {
  // 状态
  mood: '情绪',
  sleep: '睡眠',
  energy: '精力',

  // 身体
  weight: '体重',
  bodyfat: '体脂',
  resting_hr: '静息心率',

  // 运动
  run: '跑步',
  lift: '力量训练',
  swim: '游泳',
  cycle: '骑行',
  walk: '步行',
  other: '其他运动',

  // 成长轨迹
  stage: '阶段',
  milestone: '里程碑',

  // 技能 / 学习
  skill_practice: '学习记录',
  skill_level: '技能等级',

  // 地理
  visit: '到访',
  residence: '居住',

  // 阅读
  book_read: '阅读记录',
  book_note: '读书笔记',

  // 财务
  income: '收入',
  expense: '支出',
  invest: '投资',

  // 人际
  meet: '见面',
  event: '活动',
  review: '复盘',

  // 目标
  goal: '目标',
  habit_checkin: '习惯打卡',

  // 作品
  publish: '发布',
  talk: '演讲',
  cert: '证书',
  course: '课程',
  project: '项目',

  // 趋势
  observation: '观察',
  signal: '信号',
};

/** 取 kind 的中文名；没登记的直接回显（宁可显示英文，也不要显示错的中文） */
export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind;
}

/** 某个域下所有 kind 的中文名，顺序与 DOMAIN_KINDS 一致 */
export function kindOptions(
  kinds: readonly string[],
): Array<{ value: string; label: string }> {
  return kinds.map((k) => ({ value: k, label: kindLabel(k) }));
}

export { KIND_LABEL };
export type { Domain };