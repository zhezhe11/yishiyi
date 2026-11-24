/**
 * 联网 agent 的共用类型。
 *
 * 规划（planner）、检索、核验、综述四步都围绕这几个形状转，
 * 消息里存的 sources 也是这里定义的子集。
 */

export type AgentMode = 'search' | 'deep' | 'hot' | 'watch';

/** 一条通用检索结果。平台来源（B站 / 维基 / HN / GitHub）先统一成这个形状再交给核验 */
export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  /** 发布时间（毫秒）。拿不到就是 null —— 不猜 */
  publishedAt: number | null;
  /** 平台原生热度（播放、赞同…）。没有就留空 */
  heat?: { label: string; value: number } | null;
}

/** 来源等级：A 官方/一手，B 媒体，C 其他，D 弱来源 */
export type SourceLevel = 'A' | 'B' | 'C' | 'D';

export type SourceVerdict = '已证实' | '媒体单源' | '单源待证' | '存疑';

export interface AgentSource {
  title: string;
  url: string;
  /** 域名，用于分源与展示 */
  site: string;
  snippet: string;
  publishedAt: number | null;
  level: SourceLevel;
  verdict: SourceVerdict;
  /** 平台原生热度（播放、赞同…）；通用搜索的来源没有 */
  heat: { label: string; value: number } | null;
  /** 只拿到摘要，还是读过正文 */
  read: 'snippet' | 'full';
}

export interface AgentPlan {
  mode: AgentMode;
  queries: string[];
  /** watch 模式下的主题 */
  topic?: string;
  watchAction?: 'add' | 'check' | 'none';
}

export interface AgentProgress {
  stage: 'planning' | 'searching' | 'verifying' | 'answering';
  /** 目前找到多少条来源 */
  found: number;
  /** 第几轮（深度模式最多 2 轮） */
  round: number;
}

/** 消息里携带的来源（比 AgentSource 少几个内部字段） */
export interface MessageSource {
  title: string;
  url: string;
  site: string;
  publishedAt: number | null;
  verdict: SourceVerdict;
  /** 平台原生热度；旧消息没有这个字段，照常渲染 */
  heat?: { label: string; value: number } | null;
}

export interface AgentMeta {
  mode: AgentMode;
  queries: string[];
  rounds: number;
  searchProvider: string;
  elapsedMs: number;
}
