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

export const DOMAIN_META: Record<Domain, DomainMeta> = {
  state: { label: '状态', short: '状态', icon: 'clock', badge: 'b-purple', dot: 'var(--blue)', href: '/fitness' },
  body: { label: '身体', short: '体重', icon: 'scale', badge: 'b-green', dot: 'var(--green)', href: '/fitness' },
  sport: { label: '健身', short: '健身', icon: 'dumbbell', badge: 'b-blue', dot: 'var(--blue)', href: '/fitness' },
  stage: { label: '成长轨迹', short: '时间线', icon: 'timeline', badge: 'b-red', dot: 'var(--red)', href: '/timeline' },
  skill: { label: '学习', short: '学习', icon: 'bookOpen', badge: 'b-green', dot: 'var(--green)', href: '/learning' },
  geo: { label: '城市', short: '城市', icon: 'pin', badge: 'b-purple', dot: '#7C63D8', href: '/cities' },
  reading: { label: '书籍', short: '书籍', icon: 'book', badge: 'b-amber', dot: 'var(--amber)', href: '/books' },
  finance: { label: '财务', short: '财务', icon: 'trend', badge: 'b-amber', dot: 'var(--amber)', href: '/' },
  social: { label: '人际', short: '人际', icon: 'grid', badge: 'b-gray', dot: 'var(--txt-3)', href: '/' },
  goal: { label: '目标', short: '目标', icon: 'check', badge: 'b-blue', dot: 'var(--blue)', href: '/' },
  work: { label: '作品', short: '作品', icon: 'copy', badge: 'b-gray', dot: 'var(--txt-3)', href: '/' },
  trend: { label: '未来趋势', short: '趋势', icon: 'trend', badge: 'b-amber', dot: 'var(--amber)', href: '/trends' },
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