/**
 * 客户端侧的模型接入上下文。
 *
 * 从本地数据库读接入点配置 → 解密 Key → 造一个可用的 Provider 实例。
 * 浏览器里直连（不经过我们自己的服务器）。
 */

import { createProvider, type LLMProvider } from '@/lib/providers';
import { decryptSecret } from '@/lib/keys/crypto';
import { listProviders, type ProviderRow } from '@/lib/db/providers';
import type { DbClient } from '@/lib/db/client';
import type { LLMPurpose, TrustTier } from '@/lib/providers/types';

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

/** 用某个任务档发一次对话 */
export async function ask(
  ctx: AiContext,
  args: {
    purpose: LLMPurpose;
    system?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    maxTokens?: number;
    signal?: AbortSignal;
  },
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!ctx.ready || !ctx.provider) {
    return { ok: false, error: ctx.error ?? '没有可用的模型接入点' };
  }
  const model = modelFor(ctx, args.purpose);
  if (!model) {
    return {
      ok: false,
      error: '这个接入点没填模型名 —— 在「设置 › AI 连接」里点「从上游获取」。',
    };
  }

  try {
    const res = await ctx.provider.complete({
      model,
      system: args.system,
      messages: args.messages,
      maxTokens: args.maxTokens ?? 4096,
      signal: args.signal,
    });

    // 空回复必须当成错误报出来，否则界面上是一张空白气泡 —— 用户不知道发生了什么
    if (!res.text || res.text.trim() === '') {
      return { ok: false, error: explainEmpty(res) };
    }

    return { ok: true, text: res.text };
  } catch (err) {
    return { ok: false, error: errText(err) };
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

/* ------------------------------------------------------------------ */
/* 给模型的数据上下文                                                   */
/* ------------------------------------------------------------------ */

import type { RecordRow } from '@/lib/db/records';
import { DOMAIN_META } from './presentation';
import { num, payloadOf, str } from './derive';
import { policyOf } from '@/lib/sensitivity/policy';

/**
 * 把本地记录压成一段可以塞进提示词的文本。
 *
 * **按域采样，不是取全局最近 N 条。** 这是个踩过的坑：
 * 运动和状态几乎天天有，全局取最近 60 条会把更早的城市、书籍、
 * 里程碑全挤出去，模型就会说「我只看到泉州」。
 */
export function buildDataContext(
  records: RecordRow[],
  opts: { perDomain?: number } = {},
): string {
  if (records.length === 0) return '（还没有任何记录）';

  const perDomain = opts.perDomain ?? 12;

  const groups = new Map<string, RecordRow[]>();
  for (const r of records) {
    const list = groups.get(r.domain) ?? [];
    list.push(r);
    groups.set(r.domain, list);
  }

  const counts = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([d, list]) => `${DOMAIN_META[d as keyof typeof DOMAIN_META]?.label ?? d} ${list.length}`)
    .join(' · ');

  const sections: string[] = [];

  for (const [domain, list] of groups) {
    const label = DOMAIN_META[domain as keyof typeof DOMAIN_META]?.label ?? domain;
    const sorted = [...list].sort(
      (a, b) =>
        new Date(b.occurred_at as unknown as string).getTime() -
        new Date(a.occurred_at as unknown as string).getTime(),
    );
    const shown = sorted.slice(0, perDomain);
    const lines = shown.map(formatRow);
    const rest = sorted.length - shown.length;
    sections.push(
      `【${label}】共 ${sorted.length} 条${rest > 0 ? `，以下是最近 ${shown.length} 条` : ''}\n${lines.join('\n')}`,
    );
  }

  return [`各域记录数：${counts}`, '', ...sections].join('\n\n');
}

function formatRow(r: RecordRow): string {
  const d = new Date(r.occurred_at as unknown as string);
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(
    d.getDate(),
  ).padStart(2, '0')}`;
  const bits = topFields(r);
  const title = r.title ? String(r.title) : '';
  const note = r.note ? ` — ${r.note}` : '';
  return `- ${date} ${title}${bits ? `（${bits}）` : ''}${note}`;
}

/** 挑几个能说明"这是哪条"的字段 —— 数字之外也要带地名、书名、人名 */
function topFields(r: RecordRow): string {
  const p = payloadOf(r);
  const policy = policyOf(r.domain as Parameters<typeof policyOf>[0]);
  const out: string[] = [];

  // 先放标识性文本，否则城市记录只会显示"天数 3"，城市名反而丢了
  for (const key of ['place', 'personName', 'author', 'name', 'org', 'stageTitle', 'role']) {
    const v = str(p, key);
    if (v) {
      out.push(v);
      break;
    }
  }

  for (const f of policy.fields) {
    if (out.length >= 4) break;
    if (f.shape !== 'number' && f.shape !== 'money') continue;
    const v = num(p, f.path);
    if (v === null) continue;
    out.push(`${fieldLabel(r.domain, f.path)} ${v}${f.unit ?? ''}`);
  }

  if (out.length === 0) {
    const cat = str(p, 'category') ?? str(p, 'purpose') ?? str(p, 'activity');
    if (cat) out.push(cat);
  }
  return out.join('，');
}

const FIELD_LABEL: Record<string, string> = {
  distanceKm: '距离',
  durationMin: '时长',
  weightKg: '体重',
  sleepHours: '睡眠',
  mood: '情绪',
  energy: '精力',
  amount: '金额',
  days: '天数',
  progress: '进度',
  level: '熟练度',
  rating: '评分',
};

function fieldLabel(domain: string, path: string): string {
  void domain;
  return FIELD_LABEL[path] ?? path;
}
