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
      maxTokens: args.maxTokens ?? 1200,
      signal: args.signal,
    });
    return { ok: true, text: res.text };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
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
 * 模型看不到数据库，想回答"这个月我练了几次"就得先把数据给它。
 * 这里只放最近 N 条 + 各域计数 —— 一次几千条会把上下文撑爆。
 */
export function buildDataContext(
  records: RecordRow[],
  limit = 60,
): string {
  if (records.length === 0) return '（还没有任何记录）';

  const byDomain = new Map<string, number>();
  for (const r of records) {
    byDomain.set(r.domain, (byDomain.get(r.domain) ?? 0) + 1);
  }
  const counts = [...byDomain.entries()]
    .map(([d, n]) => `${DOMAIN_META[d as keyof typeof DOMAIN_META]?.label ?? d} ${n}`)
    .join(' · ');

  const recent = [...records]
    .sort(
      (a, b) =>
        new Date(b.occurred_at as unknown as string).getTime() -
        new Date(a.occurred_at as unknown as string).getTime(),
    )
    .slice(0, limit);

  const lines = recent.map((r) => {
    const d = new Date(r.occurred_at as unknown as string);
    const date = `${d.getMonth() + 1}-${d.getDate()}`;
    const domain = DOMAIN_META[r.domain as keyof typeof DOMAIN_META]?.label ?? r.domain;
    const bits = topFields(r);
    const title = r.title ? String(r.title) : '';
    const note = r.note ? ` — ${r.note}` : '';
    return `- ${date} [${domain}] ${title}${bits ? `（${bits}）` : ''}${note}`;
  });

  return [`各域记录数：${counts}`, '', '最近记录：', ...lines].join('\n');
}

/** 挑两三个数值字段写进摘要 */
function topFields(r: RecordRow): string {
  const p = payloadOf(r);
  const policy = policyOf(r.domain as Parameters<typeof policyOf>[0]);
  const out: string[] = [];
  for (const f of policy.fields) {
    if (out.length >= 3) break;
    if (f.shape !== 'number' && f.shape !== 'money') continue;
    const v = num(p, f.path);
    if (v === null) continue;
    out.push(`${fieldLabel(r.domain, f.path)} ${v}${f.unit ?? ''}`);
  }
  if (out.length === 0) {
    const cat = str(p, 'category') ?? str(p, 'place') ?? str(p, 'purpose');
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
