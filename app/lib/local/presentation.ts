/**
 * 域 → 展示信息（标签、图标、颜色、对应路由）。
 * 集中一处，避免每个页面各写一份。
 */

import type { IconName } from '@/components/ui/Icon';
import type { Domain } from '@/lib/domain/types';

export interface DomainMeta {
  label: string;
  short: string;
  icon: IconName;
  /** badge 用色，对应 .b-blue/.b-green/... */
  badge: 'b-blue' | 'b-green' | 'b-amber' | 'b-purple' | 'b-red' | 'b-gray';
  /** 活动列表里的小圆点颜色 */
  dot: string;
  href: string;
}

/**
 * 域 → 展示信息。
 *
 * dot 是各域在主色系里的**可区分**色值 —— 泳道图相邻排列时，
 * 两个域用同一个绿就分不出来了，所以每个域一个独立色相。
 */
export const DOMAIN_META: Record<Domain, DomainMeta> = {
  state: { label: '状态', short: '状态', icon: 'clock', badge: 'b-purple', dot: '#B79CFF', href: '/body?tab=state' },
  body: { label: '身体', short: '体重', icon: 'scale', badge: 'b-green', dot: '#5DC79A', href: '/body' },
  sport: { label: '健身', short: '健身', icon: 'dumbbell', badge: 'b-blue', dot: '#F09A62', href: '/body' },
  stage: { label: '成长轨迹', short: '时间线', icon: 'timeline', badge: 'b-red', dot: '#8A8FF5', href: '/timeline' },
  skill: { label: '学习', short: '学习', icon: 'bookOpen', badge: 'b-green', dot: '#5FB8E8', href: '/growth' },
  geo: { label: '城市', short: '城市', icon: 'pin', badge: 'b-purple', dot: '#4ED0A0', href: '/journey' },
  reading: { label: '书籍', short: '书籍', icon: 'book', badge: 'b-amber', dot: '#E6B45F', href: '/journey?tab=books' },
  finance: { label: '财务', short: '财务', icon: 'wallet', badge: 'b-amber', dot: '#EE7B72', href: '/life' },
  social: { label: '人际', short: '人际', icon: 'users', badge: 'b-gray', dot: '#F092BC', href: '/life?tab=social' },
  goal: { label: '目标', short: '目标', icon: 'check', badge: 'b-blue', dot: '#3ED1C4', href: '/life?tab=goal' },
  work: { label: '作品', short: '作品', icon: 'copy', badge: 'b-gray', dot: '#A8AEE8', href: '/growth?tab=work' },
  trend: { label: '未来趋势', short: '趋势', icon: 'trend', badge: 'b-amber', dot: '#C9A464', href: '/timeline?tab=trends' },
};

/** 运动类型 → 中文 */
export const SPORT_LABEL: Record<string, string> = {
  run: '跑步',
  lift: '力量训练',
  swim: '游泳',
  cycle: '骑行',
  walk: '步行',
  other: '其他',
};

/** 阅读状态 */
export const READING_STATUS: Record<string, string> = {
  reading: '在读',
  finished: '读完',
  abandoned: '弃读',
  want: '想读',
};

/** 趋势作用域 / 跨度 / 状态 */
export const TREND_SCOPE: Record<string, string> = {
  society: '社会',
  personal: '个人',
};
export const TREND_HORIZON: Record<string, string> = {
  near: '近期',
  mid: '中期',
  long: '长期',
};
export const TREND_STATUS: Record<string, string> = {
  tracking: '追踪中',
  confirmed: '已验证',
  dropped: '已放弃',
};

/** 技能类别 */
export const SKILL_CATEGORY: Record<string, string> = {
  hard: '技术',
  soft: '软技能',
  domain: '领域',
};

/** 技能来源 */
export const SKILL_SOURCE: Record<string, string> = {
  learn: '学习',
  practice: '练习',
  use: '使用',
};

/** 到访目的 */
export const GEO_PURPOSE: Record<string, string> = {
  live: '居住',
  work: '工作',
  study: '求学',
  travel: '旅行',
  other: '其他',
};

/** 地点类型 */
export const GEO_PLACE_TYPE: Record<string, string> = {
  country: '国家',
  city: '城市',
  district: '区县',
  region: '地区',
  venue: '场馆',
};

/** 人际活动类型 */
export const SOCIAL_ACTIVITY: Record<string, string> = {
  meet: '见面',
  call: '通话',
  event: '活动',
  conflict: '冲突',
  milestone: '里程碑',
  review: '复盘',
};

/** 财务类型 */
export const FINANCE_TYPE: Record<string, string> = {
  income: '收入',
  expense: '支出',
  invest: '投资',
};

/** 币种 */
export const CURRENCY_LABEL: Record<string, string> = {
  CNY: '人民币',
  USD: '美元',
  EUR: '欧元',
  JPY: '日元',
};

/** 成长轨道 */
export const TRACK_LABEL: Record<string, string> = {
  student: '学生',
  career: '职场',
};

/**
 * 枚举字段 → 中文。键是 `域.字段路径`。
 * 发给模型时数值和分类标签要可读 —— 一串 `run` / `travel` 模型也能猜，
 * 但没必要让它猜。
 */
export const ENUM_LABEL: Record<string, Record<string, string>> = {
  'sport.sport': SPORT_LABEL,
  'reading.status': READING_STATUS,
  'skill.category': SKILL_CATEGORY,
  'skill.source': SKILL_SOURCE,
  'geo.purpose': GEO_PURPOSE,
  'geo.placeType': GEO_PLACE_TYPE,
  'social.activity': SOCIAL_ACTIVITY,
  'finance.type': FINANCE_TYPE,
  'finance.currency': CURRENCY_LABEL,
  'stage.track': TRACK_LABEL,
};

/**
 * 字段 → 中文名。键是 `域.字段路径`，没有域内覆盖时回落到裸路径。
 */
export const FIELD_LABEL: Record<string, string> = {
  'sport.durationMin': '时长',
  'sport.distanceKm': '距离',
  'sport.rpe': '强度',
  'sport.isPb': '是否破纪录',
  'sport.sets': '组次',
  'state.mood': '情绪',
  'state.stress': '压力',
  'state.energy': '精力',
  'state.sleepHours': '睡眠',
  'state.sleepQuality': '睡眠质量',
  'body.weightKg': '体重',
  'body.bodyFatPct': '体脂',
  'body.restingHr': '静息心率',
  'geo.days': '停留天数',
  'geo.rating': '评分',
  'geo.cost': '花费',
  'geo.tags': '标签',
  'geo.country': '国家',
  'reading.pages': '页数',
  'reading.rating': '评分',
  'reading.topics': '主题',
  'reading.title': '书名',
  'reading.author': '作者',
  'finance.amount': '金额',
  'finance.category': '分类',
  'social.durationMin': '时长',
  'skill.level': '熟练度',
  'skill.progress': '进度',
  'skill.durationMin': '时长',
  'skill.topicPath': '路径',
  'skill.evidence': '证据',
  'skill.source': '来源',
  'skill.category': '类别',
  'skill.name': '技能',
  'stage.level': '层级',
  'stage.isCurrent': '是否当前',
  'stage.startDate': '开始',
  'stage.endDate': '结束',
  'work.count': '数量',
  'goal.progress': '进度',
};

/** 取字段中文名 */
export function labelOf(domain: string, path: string): string {
  return FIELD_LABEL[`${domain}.${path}`] ?? FIELD_LABEL[path] ?? path;
}

/** 协议 */
export const PROTOCOL_LABEL: Record<string, string> = {
  anthropic: 'Anthropic 兼容',
  openai: 'OpenAI 兼容',
};

/** 外发模式（审计里会出现） */
export const MODE_LABEL: Record<string, string> = {
  aggregate: '聚合',
  numbers: '仅数值',
  masked: '脱敏文本',
  full: '原文',
  none: '不外发',
};

/** 抽取降级级别 */
export const DEGRADE_LABEL: Record<string, string> = {
  tool: '正常',
  json_schema: '普通',
  prompt: '兼容',
  repair: '修复',
  review: '需确认',
};