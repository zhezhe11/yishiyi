/**
 * 探测失败的原因分类。
 *
 * 核心要求（§14.6）：**必须区分「Key 错」和「网络不通」**。
 * 这是国内用户最高频的误判 —— 频率最高的失败原因不是 Key 写错，
 * 而是网络访问不了 api.anthropic.com。
 *
 * 浏览器里还有一个坑：跨域被拦截时 fetch 也抛 TypeError，
 * 和真的连不上长得一模一样 —— 所以要单独归为 cors。
 */

import { llmErrorFromStatus } from '@/lib/providers/errors';

export type ProbeErrorKind =
  | 'auth'          // Key 不正确或已过期
  | 'not_found'     // 端点不存在（Base URL 可能填错）
  | 'network'       // 网络不可达
  | 'cors'          // 浏览器跨域被拦截
  | 'timeout'       // 超时
  | 'tls'           // 证书问题
  | 'rate_limit'    // 被限流
  | 'overloaded'    // 服务繁忙
  | 'server'        // 服务端错误
  | 'bad_request'   // 请求有问题（Key 格式对但请求不合法）
  | 'protocol'      // 连上了但响应格式不符
  | 'unknown';

export interface ProbeFailure {
  kind: ProbeErrorKind;
  /** 面向用户的一句话 */
  title: string;
  /** 可能原因 —— 把「Key 问题」和「网络问题」分开列（§14.6） */
  causes: string[];
  /** 是否值得换下一个候选继续试 */
  tryNextCandidate: boolean;
  /** 是否值得原样重试 */
  retryable: boolean;
  status?: number;
  /** 原始错误摘要，便于排查 */
  raw?: string;
}

/** Key 相关的可能原因 */
export const KEY_CAUSES = [
  'API Key 不正确或已过期',
  'Key 属于另一个服务商或环境（如中转站的 Key 不能用在官方）',
] as const;

/** 网络 / 地址相关的可能原因 */
export const NETWORK_CAUSES = [
  '当前网络无法访问该地址',
  '如果是在浏览器里，也可能是该服务商没有开放跨域直连（CORS）',
] as const;

/** 地址填错相关的可能原因 */
export const ADDRESS_CAUSES = [
  'Base URL 填错了 —— 多数服务商不带结尾的 /v1，程序会自动补',
  '该地址可能不是 OpenAI 兼容或 Anthropic 兼容的服务商',
] as const;

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.document !== 'undefined';
}

/**
 * 把 HTTP 状态码归类。
 *
 * 状态码 → 错误码的映射统一由 lib/providers/errors.ts 决定，
 * 这里只负责把错误码翻译成面向用户的一句话与可能原因。
 * 避免两处各写一套映射然后慢慢漂移。
 */
export function classifyStatus(status: number): Omit<ProbeFailure, 'raw'> {
  const { code } = llmErrorFromStatus(status);

  if (code === 'auth') {
    return status === 403
      ? {
          kind: 'auth',
          title: '无权访问',
          causes: [...KEY_CAUSES, '该 Key 可能没有这个模型或端点的权限'],
          tryNextCandidate: true,
          retryable: false,
          status,
        }
      : {
          kind: 'auth',
          title: '鉴权失败',
          causes: [...KEY_CAUSES],
          tryNextCandidate: true,
          retryable: false,
          status,
        };
  }

  if (code === 'not_found') {
    return {
      kind: 'not_found',
      title: status === 405 || status === 501 ? '该端点不支持此方法' : '端点不存在',
      causes: [...ADDRESS_CAUSES],
      tryNextCandidate: true,
      retryable: false,
      status,
    };
  }

  if (code === 'rate_limit') {
    return {
      kind: 'rate_limit',
      title: '被限流',
      causes: ['请求过于频繁', 'Key 的额度已用尽'],
      tryNextCandidate: true,
      retryable: true,
      status,
    };
  }

  if (code === 'bad_request') {
    return {
      kind: 'bad_request',
      title: '请求被拒绝',
      causes: [...KEY_CAUSES, '模型名或参数不被该服务商接受'],
      tryNextCandidate: true,
      retryable: false,
      status,
    };
  }

  if (code === 'overloaded') {
    return {
      kind: 'overloaded',
      title: '服务繁忙',
      causes: ['服务商当前负载较高，稍后重试即可'],
      tryNextCandidate: true,
      retryable: true,
      status,
    };
  }

  if (code === 'server' || code === 'timeout' || code === 'network') {
    return {
      kind: 'server',
      title: '服务端错误',
      causes: ['服务商内部错误，稍后重试'],
      tryNextCandidate: true,
      retryable: true,
      status,
    };
  }

  return {
    kind: 'unknown',
    title: `未预期的响应（${status}）`,
    causes: ['该服务商的行为与标准协议不一致'],
    tryNextCandidate: true,
    retryable: false,
    status,
  };
}

/**
 * 把 fetch 抛出的异常归类。
 *
 * 浏览器里 CORS 被拦截和真连不上都是 TypeError，只能靠运行环境区分：
 * 浏览器 + TypeError → 报 cors（原因说不准，几种可能都列出来）；
 * 服务端 → 报 network。
 */
export function classifyThrown(err: unknown): Omit<ProbeFailure, 'raw'> {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (name === 'AbortError' || /abort/i.test(msg)) {
    return {
      kind: 'timeout',
      title: '连接超时',
      causes: ['服务商响应太慢或网络不通', '如果网络本身正常，可能是服务商在当前地区不可达'],
      tryNextCandidate: true,
      retryable: true,
    };
  }

  if (/certificate|ssl|tls/i.test(msg)) {
    return {
      kind: 'tls',
      title: '证书校验失败',
      causes: ['该地址使用了无效的证书', '企业网络或代理可能拦截了 TLS'],
      tryNextCandidate: true,
      retryable: false,
    };
  }

  if (name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(msg)) {
    if (isBrowser()) {
      return {
        kind: 'cors',
        // 浏览器只给一个 TypeError：跨域 / DNS / 端口被禁 / 对方没跑都长这样。
        // 断言成「跨域被拦截」会把人带偏，只能把几种可能都列出来。
        title: '请求没能发出去',
        causes: [
          '地址或端口写错，或者对方服务没在运行',
          '该服务商没有开放浏览器直连（缺少 CORS 响应头）',
          '可以先用浏览器直接打开 Base URL，确认这个地址本身是通的',
        ],
        tryNextCandidate: true,
        retryable: false,
      };
    }
    return {
      kind: 'network',
      title: '无法连接',
      causes: [...NETWORK_CAUSES],
      tryNextCandidate: true,
      retryable: true,
    };
  }

  return {
    kind: 'unknown',
    title: '连接失败',
    causes: ['发生了未预期的错误'],
    tryNextCandidate: true,
    retryable: true,
  };
}

export interface CauseGroups {
  key: string[];
  network: string[];
  other: string[];
}

/**
 * 把多次失败的���因归类，供 UI 分组展示。
 * §14.6：把「网络问题」和「Key 问题」分开列出。
 */
export function groupCauses(failures: ProbeFailure[]): CauseGroups {
  const key = new Set<string>();
  const network = new Set<string>();
  const other = new Set<string>();

  for (const f of failures) {
    const bucket =
      f.kind === 'auth' || f.kind === 'bad_request'
        ? key
        : f.kind === 'network' || f.kind === 'cors' || f.kind === 'timeout' || f.kind === 'tls'
          ? network
          : other;
    for (const c of f.causes) bucket.add(c);
  }

  return {
    key: [...key],
    network: [...network],
    other: [...other],
  };
}
