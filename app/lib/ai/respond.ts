/**
 * 一次用户回合的编排：意图分流 → 模型调用 → 数据提交 → 返回结果。
 *
 * 这层不知道 React 存在，也不碰会话持久化 —— 那是 useAiConversation 的事。
 * 它只回答一个问题：「这句话该怎么处理，结果是什么？」
 *
 * 分流规则：
 *   resolveIntent 判成 record → capture()
 *     ├─ stored        → 记录 + 可能的待办，生成 record 消息
 *     ├─ planned       → 只生成待办，生成 AI 文本消息
 *     ├─ not_a_record  → 退回 runChat
 *     └─ 其他错误      → 生成 error 消息
 *   判成 chat → runChat，携带最近几轮历史 + 按信任等级裁剪的数据上下文
 */

import { capture } from '@/lib/capture/pipeline';
import { runAgent } from '@/lib/agent/run';
import type { AgentProgress } from '@/lib/agent/types';
import { addPlannedTodos } from '@/lib/local/planned-todos';
import { ask, explainModelError, modelFor, type AiContext } from '@/lib/local/ai';
import { buildScopedContext, type ScopedContext } from '@/lib/local/scoped-context';
import { appendAudit } from '@/lib/db/audit';
import { resolveIntent } from '@/lib/local/intent';
import type { DbClient } from '@/lib/db/client';
import type { RecordRow } from '@/lib/db/records';
import type { ChatMessage, ChatRecordRef } from '@/lib/db/ai-sessions';
import type { Prefs } from '@/lib/local/prefs';

export type InputMode = 'auto' | 'record' | 'chat' | 'research';
export type RespondKind = 'record' | 'planned' | 'chat' | 'error';
/** 阶段 —— UI 用它显示「正在规划 / 检索 / 核验 / 回答 / 保存」 */
export type RespondStage = 'parsing' | 'planning' | 'searching' | 'verifying' | 'answering';

export interface RespondInput {
  db: DbClient;
  userId: string;
  ai: AiContext;
  records: RecordRow[];
  text: string;
  mode: InputMode;
  withData: boolean;
  /** 当前会话的历史消息（不含本次要发的那句） */
  history: ChatMessage[];
  prefs: Prefs;
  signal?: AbortSignal;
  onStage?: (stage: RespondStage) => void;
  /** agent 回合的细粒度进度：找到多少来源、第几轮 */
  onProgress?: (p: AgentProgress) => void;
}

export interface RespondResult {
  kind: RespondKind;
  message: ChatMessage;
  /** 普通提问时的数据裁剪结果 —— 用于「这次实际发送了什么」的透明展示 */
  scope?: ScopedContext;
  /** 有记录写入，调用方需要 refresh store */
  refreshRecords: boolean;
}

export async function respond(input: RespondInput): Promise<RespondResult> {
  const intent = resolveIntent(input.text, input.mode);
  if (intent === 'record') {
    const handled = await runRecord(input);
    if (handled) return handled;
  }
  if (intent === 'agent') {
    const res = await runAgent({
      db: input.db,
      userId: input.userId,
      ai: input.ai,
      records: input.records,
      text: input.text,
      history: input.history,
      prefs: input.prefs,
      withData: input.withData,
      forcedDeep: input.mode === 'research',
      signal: input.signal,
      onProgress: input.onProgress,
    });
    return { kind: 'chat', message: res.message, refreshRecords: false };
  }
  return runChat(input);
}

/* ------------------------------------------------------------------ */

async function runRecord(input: RespondInput): Promise<RespondResult | null> {
  const { db, userId, ai, prefs, signal } = input;

  const fail = (text: string): RespondResult => ({
    kind: 'error',
    message: { role: 'ai', text, error: true, at: Date.now() },
    refreshRecords: false,
  });

  if (!ai.ready || !ai.provider) {
    return fail(ai.error ?? '还没有配置接入点 —— 在「设置 › AI 连接」里加一个');
  }
  const model = modelFor(ai, 'parse');
  if (!model) {
    return fail('这个接入点没填解析模型 —— 在「设置 › AI 连接」里点「从上游获取」');
  }

  input.onStage?.('parsing');
  const res = await capture({
    db,
    userId,
    text: input.text,
    provider: ai.provider,
    providerTier: ai.tier,
    model,
    deviceId: 'local',
    thirdPartyNamePolicy: prefs.thirdPartyNamePolicy,
    aggregatePsychState: prefs.aggregatePsychState,
    vote: prefs.parseVote,
    signal,
  });

  if (res.status === 'not_a_record') return null;

  if (res.status === 'planned') {
    const planned = await addPlannedTodos(db, { userId, plans: res.plans });
    return {
      kind: 'planned',
      message: {
        role: 'ai',
        text:
          planned.length > 0
            ? `已把 ${planned.length} 件未来要做的事加入待办：${planned.map((t) => t.title).join('、')}`
            : '这些事项已经在待办里了。',
        at: Date.now(),
      },
      refreshRecords: false,
    };
  }

  if (res.status === 'stored') {
    const planned = await addPlannedTodos(db, { userId, plans: res.plans });
    const refs: ChatRecordRef[] = res.records.map((r) => ({
      id: r.id,
      title: r.title,
      domain: r.domain,
      kind: r.kind,
      needsReview: r.needsReview,
    }));
    // 模型缺信息时给的问题 —— 落在同一条消息里，不另起一轮
    const asks = (res.clarifications ?? [])
      .map((c) => c.question.trim())
      .filter(Boolean)
      .slice(0, 2);
    const base =
      planned.length > 0
        ? `记下 ${refs.length} 条，另加入 ${planned.length} 件待办`
        : `记下 ${refs.length} 条`;

    return {
      kind: 'record',
      message: {
        role: 'record',
        text: asks.length > 0 ? `${base} · 想确认：${asks.join('；')}` : base,
        records: refs,
        at: Date.now(),
      },
      refreshRecords: true,
    };
  }

  if (res.status === 'needs_trusted_provider') {
    return fail(
      '这个接入点的信任等级是「' +
        (ai.tier === 'semi' ? '不确定' : '完全不信') +
        '」，只允许发数值，不能用自然语言记录。想用的话去设置里改成「我信这个服务商」。',
    );
  }

  return fail(explainModelError(res.error.message, model));
}

/* ------------------------------------------------------------------ */

/** 历史里该带哪些：最近几轮 user/ai，record 消息转成摘要，不带 UI 细节 */
const HISTORY_LIMIT = 6;
const HISTORY_TEXT_LIMIT = 400;

function historyForModel(history: ChatMessage[]): {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  recordSummary: string;
} {
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const recordLines: string[] = [];

  // 从后往前取，保证最近的几轮优先
  const recent = history.slice(-HISTORY_LIMIT * 2);
  for (const m of recent) {
    if (m.role === 'user') {
      messages.push({ role: 'user', content: m.text.slice(0, HISTORY_TEXT_LIMIT) });
    } else if (m.role === 'ai' && !m.error) {
      messages.push({ role: 'assistant', content: m.text.slice(0, HISTORY_TEXT_LIMIT) });
    } else if (m.role === 'record') {
      const titles = (m.records ?? []).map((r) => r.title ?? '未命名').join('、');
      recordLines.push(`用户记录了：${titles}`);
    }
  }

  // 只保留最后 HISTORY_LIMIT 条对话消息
  return {
    messages: messages.slice(-HISTORY_LIMIT),
    recordSummary: recordLines.slice(-3).join('\n'),
  };
}

async function runChat(input: RespondInput): Promise<RespondResult> {
  const { db, userId, ai, records, prefs, signal } = input;

  const scope = input.withData
    ? buildScopedContext({
        records,
        tier: ai.tier,
        providerId: ai.provider?.config.id ?? 'local',
        thirdPartyNamePolicy: prefs.thirdPartyNamePolicy,
        aggregatePsychState: prefs.aggregatePsychState,
      })
    : null;

  const { messages: historyMessages, recordSummary } = historyForModel(input.history);

  const systemParts = [
    '你在帮用户解读他自己记录的人生数据。',
    '事实类问题：只根据给出的数据回答，数据里没有的就直说没有，不要编。',
    '如果用户问的是趋势、预测或"接下来可能会怎样"，可以基于已有数据做推断，',
    '但必须明确写成「推测」而不是既成事实，并说明依据是哪几条记录。',
    '中文回答，简洁；需要时用分点，不要长篇大论。',
  ];
  if (recordSummary) systemParts.push(`\n本对话中已发生的记录操作：\n${recordSummary}`);
  if (scope) systemParts.push(`\n以下是用户的数据（只读，用于回答问题）：\n${scope.text}`);

  input.onStage?.('answering');
  const res = await ask(ai, {
    purpose: 'analyze',
    system: systemParts.join(''),
    messages: [...historyMessages, { role: 'user', content: input.text }],
    maxTokens: 4096,
    signal,
  });

  await appendAudit(db, {
    userId,
    purpose: 'analyze',
    providerId: ai.provider?.config.id ?? null,
    providerName: ai.providerName || '未命名接入点',
    providerTier: ai.tier,
    mode: scope ? scope.mode : 'none',
    recordCount: scope?.included ?? 0,
    payloadBytes: scope ? new TextEncoder().encode(scope.text).length : undefined,
    inputTokens: res.ok ? res.usage?.inputTokens ?? null : null,
    outputTokens: res.ok ? res.usage?.outputTokens ?? null : null,
    latencyMs: res.latencyMs,
    degradeLevel: 'tool',
    maskedCounts: scope?.maskedCounts ?? undefined,
  }).catch(() => undefined);

  return {
    kind: res.ok ? 'chat' : 'error',
    message: {
      role: 'ai',
      text: res.ok ? res.text : res.error,
      error: !res.ok,
      at: Date.now(),
    },
    scope: scope ?? undefined,
    refreshRecords: false,
  };
}
