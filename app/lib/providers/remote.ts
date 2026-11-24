'use client';

/**
 * 远程接入点。
 *
 * 浏览器不再拿 API Key：每次调用只把「要问什么」发给自己的服务端，
 * 由服务端解密 Key、发往上游。界面层看到的仍是原来的 LLMProvider 接口，
 * 所以 ask() / parseNarration() / agent 都不用改。
 */

import type {
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ProbeResult,
  Protocol,
  ProviderConfig,
  StructuredRequest,
  StructuredResult,
  TrustTier,
  LLMPurpose,
} from '@/lib/providers/types';

export interface RemoteProviderInfo {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  tier: TrustTier;
  models: Partial<Record<LLMPurpose, string>>;
}

export interface RemoteContext {
  ready: boolean;
  error?: string;
  provider?: RemoteProviderInfo;
}

/** 去掉不能过 JSON 的字段（AbortSignal） */
function wire<T extends { signal?: AbortSignal }>(req: T): Omit<T, 'signal'> {
  const copy = { ...req };
  delete copy.signal;
  return copy;
}

async function callLlm<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new Error('这个版本没有连到账号服务');
  const data = (await res.json()) as { result?: T; error?: string };
  if (res.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('yishiyi:unauthorized'));
  }
  if (!res.ok) throw new Error(data.error ?? '模型调用失败');
  return data.result as T;
}

export async function fetchRemoteContext(providerId?: string): Promise<RemoteContext> {
  try {
    return await callLlm<RemoteContext>({ op: 'context', providerId });
  } catch (err) {
    return { ready: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 设置页「测试」用：服务端用已存的 Key 探测，浏览器没有钥匙 */
export function probeRemoteProvider(providerId: string): Promise<ProbeResult> {
  return callLlm<ProbeResult>({ op: 'probe', providerId });
}

/** 设置页「从上游获取模型」用 */
export function fetchRemoteModels(providerId: string): Promise<string[]> {
  return callLlm<string[]>({ op: 'models', providerId });
}

export class RemoteProvider implements LLMProvider {
  readonly id: string;
  readonly protocol: Protocol;
  readonly config: ProviderConfig;

  constructor(private readonly info: RemoteProviderInfo) {
    this.id = info.id;
    this.protocol = info.protocol;
    this.config = {
      id: info.id,
      name: info.name,
      protocol: info.protocol,
      baseUrl: info.baseUrl,
      apiKey: '',
      headers: {},
      models: info.models,
      timeoutMs: 60_000,
      maxRetries: 1,
      dailyTokenBudget: null,
      tier: info.tier,
      channel: 'proxy',
    };
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    return callLlm<CompletionResult>({
      op: 'complete',
      providerId: this.id,
      req: wire(req),
    });
  }

  /** 服务端一次返回全文；按一整段推给调用方，行为等价于无流式 */
  async stream(req: CompletionRequest, onDelta: (text: string) => void): Promise<CompletionResult> {
    const out = await this.complete(req);
    if (out.text) onDelta(out.text);
    return out;
  }

  async parseStructured<T = unknown>(req: StructuredRequest): Promise<StructuredResult<T>> {
    return callLlm<StructuredResult<T>>({
      op: 'parse',
      providerId: this.id,
      req: wire(req),
    });
  }

  async listModels(): Promise<string[]> {
    return callLlm<string[]>({ op: 'models', providerId: this.id });
  }

  async probe(): Promise<ProbeResult> {
    return callLlm<ProbeResult>({ op: 'probe', providerId: this.id });
  }
}
