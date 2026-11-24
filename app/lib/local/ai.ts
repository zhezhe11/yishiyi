/**
 * 客户端侧的模型接入上下文。
 *
 * 从本地数据库读接入点配置 → 解密 Key → 造一个可用的 Provider 实例。
 * 浏览器里直连（不经过我们自己的服务器）。
 */

import { createProvider, type LLMProvider } from '@/lib/providers';
import { RemoteProvider, fetchRemoteContext } from '@/lib/providers/remote';
import { isRemote } from '@/lib/data/remote';
import { decryptSecret } from '@/lib/keys/crypto';
import { listProviders, type ProviderRow } from '@/lib/db/providers';
import type { DbClient } from '@/lib/db/client';
import type { LLMPurpose, TrustTier, Usage } from '@/lib/providers/types';

export interface AiContext {
  /** 有没有可用的接入点 */
  ready: boolean;
  provider: LLMProvider | null;
  providerName: string;
  tier: TrustTier;
  models: Partial<Record<LLMPurpose, string>>;
  /** 没有接入点时给用户看的一句话 */
  error?: string;
}

export const NO_PROVIDER: AiContext = {
  ready: false,
  provider: null,
  providerName: '',
  tier: 'semi',
  models: {},
};

/** 读取默认接入点并解密 */
export async function loadAiContext(
  db: DbClient,
  userId: string,
): Promise<AiContext> {
  // 服务端模式：Key 不出服务器，浏览器只拿到接入点的公开信息
  if (isRemote(db)) {
    const remote = await fetchRemoteContext();
    if (!remote.ready || !remote.provider) {
      return { ...NO_PROVIDER, error: remote.error ?? '没有可用的模型接入点' };
    }
    return {
      ready: true,
      provider: new RemoteProvider(remote.provider),
      providerName: remote.provider.name,
      tier: remote.provider.tier,
      models: remote.provider.models,
    };
  }

  let rows: ProviderRow[];
  try {
    rows = await listProviders(db, userId);
  } catch (err) {
    return { ...NO_PROVIDER, error: `读接入点失败：${errText(err)}` };
  }

  const row = rows.find((r) => r.is_default) ?? rows[0];
  if (!row) {
    return {
      ...NO_PROVIDER,
      error: '还没有配置接入点 —— 在「设置 › AI 连接」里加一个。',
    };
  }

  if (!row.api_key_enc) {
    return {
      ...NO_PROVIDER,
      providerName: row.name,
      error: '接入点没有填 API Key。',
    };
  }

  const apiKey = await decryptSecret(row.api_key_enc);
  if (!apiKey) {
    return {
      ...NO_PROVIDER,
      providerName: row.name,
      error: '这个 Key 是在别的设备上填的，解不开 —— 请重新填一次。',
    };
  }

  const provider = createProvider({
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.base_url,
    apiKey,
    headers: row.headers ?? {},
    authStyle: (row.auth_style as 'x-api-key' | 'bearer') ?? 'x-api-key',
    models: row.models ?? {},
    timeoutMs: row.timeout_ms,
    maxRetries: row.max_retries,
    dailyTokenBudget: null,
    tier: row.tier,
    channel: row.channel,
  });

  return {
    ready: true,
    provider,
    providerName: row.name,
    tier: row.tier,
    models: row.models ?? {},
  };
}

/** 取某个任务档的模型名 */
export function modelFor(
  ctx: AiContext,
  purpose: LLMPurpose,
): string | null {
  return ctx.models[purpose] ?? ctx.models.parse ?? ctx.models.analyze ?? null;
}

/**
 * 用某个任务档发一次对话。
 *
 * 返回里带上 usage 与耗时 —— 调用方要写审计（§27.2）。
 */
export async function ask(
  ctx: AiContext,
  args: {
    purpose: LLMPurpose;
    system?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    maxTokens?: number;
    /** 普通对话也设置总预算，避免记录被误判为提问后一直转圈 */
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<
  | { ok: true; text: string; usage?: Usage; latencyMs: number }
  | { ok: false; error: string; latencyMs: number }
> {
  const started = Date.now();

  if (!ctx.ready || !ctx.provider) {
    return {
      ok: false,
      error: ctx.error ?? '没有可用的模型接入点',
      latencyMs: Date.now() - started,
    };
  }
  const model = modelFor(ctx, args.purpose);
  if (!model) {
    return {
      ok: false,
      error: '这个接入点没填模型名 —— 在「设置 › AI 连接」里点「从上游获取」。',
      latencyMs: Date.now() - started,
    };
  }

  const budgetMs = args.timeoutMs ?? 45_000;
  const ctrl = new AbortController();
  const onExternalAbort = () => ctrl.abort();
  args.signal?.addEventListener('abort', onExternalAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const res = await Promise.race([
      ctx.provider.complete({
        model,
        system: args.system,
        messages: args.messages,
        maxTokens: args.maxTokens ?? 4096,
        signal: ctrl.signal,
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          ctrl.abort();
          resolve(null);
        }, budgetMs);
      }),
    ]);

    if (res === null) {
      return {
        ok: false,
        error: `这次回答超过 ${Math.round(budgetMs / 1000)} 秒仍未完成，请稍后重试或换一个模型。`,
        latencyMs: Date.now() - started,
      };
    }

    // 空回复必须当成错误报出来，否则界面上是一张空白气泡 —— 用户不知道发生了什么
    if (!res.text || res.text.trim() === '') {
      return { ok: false, error: explainEmpty(res), latencyMs: res.latencyMs };
    }

    return { ok: true, text: res.text, usage: res.usage, latencyMs: res.latencyMs };
  } catch (err) {
    return { ok: false, error: explainModelError(errText(err), model), latencyMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
    args.signal?.removeEventListener('abort', onExternalAbort);
    ctrl.abort();
  }
}

/** 空回复的几种成因分开说，别让用户猜 */
function explainEmpty(res: {
  reasoning?: string;
  finishReason?: string;
  raw?: unknown;
}): string {
  const fr = res.finishReason;

  // 最隐蔽的一种：推理模型把整个输出预算烧在思考上，正文一个字都没剩。
  // Anthropic 用 max_tokens，OpenAI 用 length，两个都要认。
  if (fr === 'max_tokens' || fr === 'length') {
    return (
      '输出预算被用光了（stop_reason = ' + fr + '），正文一个字都没留下。\n\n' +
      '这通常是推理模型：它先把大量 token 花在内部思考上，轮到写正文时已经没有额度。\n\n' +
      '两个办法：\n' +
      '· 换一个不推理的模型当「分析模型」（名字里带 chat / instruct，或没有 think / reason 字样）\n' +
      '· 或者换一个上下文更长、输出上限更高的模型'
    );
  }

  if (fr === 'content_filter') {
    return '内容被服务商的安全过滤拦下了（stop_reason = content_filter）。换个问法或换个接入点试试。';
  }

  if (res.reasoning && res.reasoning.trim().length > 0) {
    return (
      `模型只返回了思考过程（${res.reasoning.length} 字），没有正文。\n\n` +
      '这基本可以确定是推理模型 —— 它把内容放进了 reasoning 字段。' +
      '解决：在「设置 › AI 连接」里把「分析模型」换成一个不推理的模型，再试一次。'
    );
  }

  const keys =
    res.raw && typeof res.raw === 'object'
      ? Object.keys(res.raw as Record<string, unknown>).slice(0, 8).join(', ')
      : '（没有响应体）';

  return (
    '模型返回了空内容，且响应结构和预期不符。\n\n' +
    `响应里出现的字段：${keys}\n\n` +
    '把这一行发给我，我可以针对这个服务商的返回格式做适配。' +
    '临时办法是换一个模型或换一个接入点。'
  );
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * 模型不可用的错误要给出下一步动作。
 *
 * 服务商原话是「The model or endpoint X does not exist or you do not have access」
 * —— 用户看不出该改什么。这里补上「现在是哪个模型、去哪换」。
 */
const MODEL_PROBLEM =
  /does not exist|do not have access|not found|permission denied|不存在|无权限|未开通|没有权限/i;

export function explainModelError(message: string, model: string | null): string {
  if (!model || !/model|endpoint|模型/i.test(message) || !MODEL_PROBLEM.test(message)) {
    return message;
  }
  return (
    `当前用的模型「${model}」在这个接入点不可用。\n` +
    `去「设置 › AI 连接」点「从上游获取」，从列表里挑一个已开通的模型；` +
    `方舟这类平台的接入点通常要填 ep- 开头的 ID，而不是模型名。\n` +
    `服务商原话：${message}`
  );
}
