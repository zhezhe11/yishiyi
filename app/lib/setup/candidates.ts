/**
 * 探测候选序列 —— 配置向导"程序自己在试"的逻辑（§33.2 ①、§14.3–§14.7）。
 *
 * 用户只填一个 API Key；协议与地址由程序试出来。
 * 有自定义地址时优先试自定义（用户主动填了地址，多半是在用中转站）。
 */

import type { Protocol } from '@/lib/providers/types';
import { normalizeBaseUrl } from '@/lib/providers/endpoint';

export const OFFICIAL_BASE_URL: Record<Protocol, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
};

export interface ProbeCandidate {
  protocol: Protocol;
  baseUrl: string;
  /** 显示用，如「Anthropic 官方」 */
  label: string;
  source: 'official' | 'custom';
}

// 端点拼接已移到 lib/providers/endpoint.ts —— Provider 层也要用，
// 依赖方向应该是 setup → providers，不能反过来。
export { buildEndpoint, normalizeBaseUrl } from '@/lib/providers/endpoint';

export interface CandidateOptions {
  /** 用户填的地址；留空表示用官方 */
  customBaseUrl?: string | null;
  /** 用户的协议选择；auto 表示让程序试 */
  protocol: 'auto' | Protocol;
}

/**
 * 生成候选序列，按顺序尝试，第一个连通的即采用。
 *
 * · 指定了协议 → 只试该协议（官方 + 自定义）
 * · auto 且有自定义地址 → 自定义优先（用户主动填了地址）
 * · auto 且无自定义地址 → 官方优先，anthropic 在前
 */
export function buildCandidates(opts: CandidateOptions): ProbeCandidate[] {
  const custom = opts.customBaseUrl
    ? normalizeBaseUrl(opts.customBaseUrl)
    : null;

  const official = (protocol: Protocol): ProbeCandidate => ({
    protocol,
    baseUrl: OFFICIAL_BASE_URL[protocol],
    label: protocol === 'anthropic' ? 'Anthropic 官方' : 'OpenAI 官方',
    source: 'official',
  });

  const customCandidate = (protocol: Protocol): ProbeCandidate => ({
    protocol,
    baseUrl: custom as string,
    label: `自定义地址 · ${protocol === 'anthropic' ? 'Anthropic 兼容' : 'OpenAI 兼容'}`,
    source: 'custom',
  });

  if (opts.protocol !== 'auto') {
    const p = opts.protocol;
    return custom
      ? [customCandidate(p), official(p)]
      : [official(p)];
  }

  if (custom) {
    return [
      customCandidate('anthropic'),
      customCandidate('openai'),
      official('anthropic'),
      official('openai'),
    ];
  }

  return [official('anthropic'), official('openai')];
}
