/**
 * 面向用户的术语映射。
 *
 * 内部术语一律不出现在 L0 界面（§11.4）。所有文案集中在这里，
 * 不散落在组件里 —— 改文案只改这一个文件。
 */

import type { CapabilityKey } from '@/lib/providers/types';

export const TERMS = {
  /** 信任等级三档（§13.2） */
  trust: {
    trusted: '我信这个服务商',
    semi: '不确定',
    untrusted: '完全不信',
  },

  /** 调用通道（§32.2） */
  channel: {
    direct: '直连（推荐）',
    proxy: '经服务器转发',
  },

  /** 能力徽章（§5.4） */
  capability: {
    connect: '连通',
    json: '支持 JSON',
    tool: '支持工具调用',
    stream: '支持流式',
    listModels: '可拉取模型列表',
  },

  /** 抽取降级级别 —— 只在出错时出现（§11.4） */
  degrade: {
    tool: '正常模式',
    json_schema: '普通模式',
    prompt: '兼容模式',
    repair: '修复模式',
    review: '需人工确认',
  },
} as const;

/**
 * 能力缺失的后果说明 —— 探测结果页要告诉用户"缺这项会怎样"，
 * 而不是只显示一个 ✗（§14.5）。
 */
export const CAPABILITY_HINTS: Record<
  CapabilityKey,
  { ok: string; missing: string }
> = {
  connect: {
    ok: '可以正常使用',
    missing: '无法连接',
  },
  json: {
    ok: '结构化抽取可用',
    missing: '结构化抽取将使用普通模式，准确率可能略低',
  },
  tool: {
    ok: '可使用工具调用',
    missing: '解析将使用普通模式，准确率可能略低',
  },
  stream: {
    ok: '支持流式输出',
    missing: '长回复不会逐字显示',
  },
  listModels: {
    ok: '可自动拉取模型列表',
    missing: '需要手动填写模型 ID',
  },
};

/** 信任档位对应的默认外发模式与通道（§22.6、§32.2） */
export const TRUST_DEFAULTS = {
  trusted: { sendMode: 'masked', channel: 'direct', guard: true },
  semi: { sendMode: 'numbers', channel: 'proxy', guard: false },
  untrusted: { sendMode: 'numbers', channel: 'proxy', guard: false },
} as const;
