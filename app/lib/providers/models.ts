/**
 * 从上游拉模型列表（GET {base}/v1/models）。
 *
 * 用户不想手敲模型 ID 时点一下就好；拉不到也不影响手填 ——
 * 模型名本来就允许任意字符串（中转站别名千奇百怪）。
 */

import { buildEndpoint } from './endpoint';
import { ProviderError, llmErrorFromThrown } from './errors';
import { getJson, probeReachable } from './http';
import type { AuthStyle, LLMError, Protocol } from './types';

export interface ModelListResult {
  ok: boolean;
  models: string[];
  error?: LLMError;
}

export interface FetchModelsOptions {
  baseUrl: string;
  apiKey: string;
  protocol: Protocol;
  extraHeaders?: Record<string, string>;
  /** 中转站常用 Bearer；不传按官方 x-api-key */
  authStyle?: AuthStyle;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchModels(
  opts: FetchModelsOptions,
): Promise<ModelListResult> {
  if (!opts.apiKey.trim()) {
    return {
      ok: false,
      models: [],
      error: { code: 'auth', message: '先填 API Key', retryable: false },
    };
  }
  if (!opts.baseUrl.trim()) {
    return {
      ok: false,
      models: [],
      error: { code: 'bad_request', message: '先填 Base URL', retryable: false },
    };
  }

  try {
    const res = await getJson(
      buildEndpoint(opts.baseUrl, '/models'),
      opts.protocol,
      opts.apiKey,
      {
        timeoutMs: opts.timeoutMs ?? 20_000,
        signal: opts.signal,
        extraHeaders: opts.extraHeaders,
        authStyle: opts.authStyle,
      },
    );

    const body = res.body as {
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    // OpenAI / Anthropic 都用 {data:[{id}]}；个别中转站用 {models:[{id}]}
    const raw = body?.data ?? body?.models ?? [];
    const models = raw
      .map((m) => (typeof m?.id === 'string' ? m.id : typeof m?.name === 'string' ? m.name : null))
      .filter((x): x is string => typeof x === 'string' && x.length > 0);

    return { ok: true, models };
  } catch (err) {
    // getJson 已经把它包成 ProviderError 了，两种来源统一取 error 再判断
    const error = err instanceof ProviderError ? err.error : llmErrorFromThrown(err);
    // 没有 HTTP 状态码 = 请求根本没发出去（TypeError）。浏览器管这个叫 cors，
    // Node 里叫 network —— 两边都探一下，才能说清是「地址不通」还是「不让跨域」
    const transport = !error.status && (error.code === 'cors' || error.code === 'network');
    if (transport) {
      // 分清楚是「地址不通」还是「通了但不让跨域」—— 用户能做的事完全不同
      const reachable = await probeReachable(opts.baseUrl);
      return {
        ok: false,
        models: [],
        error: reachable
          ? {
              code: 'cors',
              message: '地址能打开，但它不允许浏览器跨域调用',
              retryable: false,
            }
          : {
              code: 'network',
              message: '这个地址连不上（地址写错、DNS 或网络不通）',
              retryable: false,
            },
      };
    }
    return { ok: false, models: [], error };
  }
}

/**
 * 按模型名猜一下该放到哪一档。
 *
 * 猜错了用户可以改 —— 这只是省去三次下拉选择，不是强制。
 */
export function suggestTiers(models: string[]): {
  parse?: string;
  analyze?: string;
  deep?: string;
} {
  if (models.length === 0) return {};

  const pick = (re: RegExp) => models.find((m) => re.test(m));

  const parse =
    pick(/haiku|mini|flash|small|lite|turbo|8b|7b|nano/i) ?? models[0];
  const deep =
    pick(/opus|pro\b|max|large|70b|72b|reason|thinking/i) ??
    models[models.length - 1];
  const analyze =
    pick(/sonnet|medium|32b|chat|general|plus/i) ??
    models[Math.min(1, models.length - 1)];

  return { parse, analyze, deep };
}