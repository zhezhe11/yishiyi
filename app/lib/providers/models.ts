/**
 * 从上游拉模型列表（GET {base}/v1/models）。
 *
 * 用户不想手敲模型 ID 时点一下就好；拉不到也不影响手填 ——
 * 模型名本来就允许任意字符串（中转站别名千奇百怪）。
 */

import { buildEndpoint } from './endpoint';
import { ProviderError, llmErrorFromThrown } from './errors';
import { getJson } from './http';
import type { LLMError, Protocol } from './types';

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
    const error =
      err instanceof ProviderError ? err.error : llmErrorFromThrown(err);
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