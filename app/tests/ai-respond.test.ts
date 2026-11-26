/**
 * 编排层测试：分流、结果形态、历史消息、数据上下文。
 * capture / ask / addPlannedTodos / buildScopedContext 全部 mock，不发真实请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/capture/pipeline', () => ({ capture: vi.fn() }));
vi.mock('@/lib/local/planned-todos', () => ({ addPlannedTodos: vi.fn() }));
vi.mock('@/lib/local/ai', () => ({
  ask: vi.fn<(ctx: unknown, args: { system?: string; messages: unknown[] }) => Promise<unknown>>(),
  modelFor: vi.fn(() => 'test-model'),
  explainModelError: (message: string) => message,
}));
vi.mock('@/lib/local/scoped-context', () => ({ buildScopedContext: vi.fn() }));
vi.mock('@/lib/db/audit', () => ({ appendAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/db/ai-sessions', () => ({ listSessionsWithMessages: vi.fn() }));

import { respond, type RespondInput } from '@/lib/ai/respond';
import { capture } from '@/lib/capture/pipeline';
import { addPlannedTodos } from '@/lib/local/planned-todos';
import { ask } from '@/lib/local/ai';
import { buildScopedContext } from '@/lib/local/scoped-context';
import { listSessionsWithMessages } from '@/lib/db/ai-sessions';
import type { SessionWithMessages } from '@/lib/db/ai-sessions';
import type { AiContext } from '@/lib/local/ai';
import type { DbClient } from '@/lib/db/client';
import { DEFAULT_PREFS } from '@/lib/local/prefs';

const ai: AiContext = {
  ready: true,
  provider: { id: 'p1', config: { id: 'p1' } } as never,
  providerName: '测试',
  tier: 'trusted',
  models: { parse: 'm', analyze: 'm' },
};

function input(over: Partial<RespondInput> = {}): RespondInput {
  return {
    db: {} as DbClient,
    userId: 'u1',
    ai,
    records: [],
    text: '今天练了肩',
    mode: 'auto',
    withData: true,
    history: [],
    prefs: DEFAULT_PREFS,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(buildScopedContext).mockReturnValue({
    text: '数据文本',
    included: 3,
    withheld: 0,
    aggregated: 0,
    counts: { masked: 3, numbers: 0, aggregate: 0, none: 0 },
    mode: 'masked',
    maskedCounts: {},
    aggregates: [],
  });
});

describe('record 分流', () => {
  it('stored：生成 record 消息，需要刷新 store', async () => {
    vi.mocked(capture).mockResolvedValue({
      status: 'stored',
      records: [{ id: 'r1', title: '练肩', domain: 'sport', kind: 'lift', level: 'tool', sendMode: 'masked', needsReview: false }],
      clarifications: [],
      degrade: 'tool',
      latencyMs: 100,
      rejected: [],
      hlc: { ms: 0, c: 0, node: 'local' },
      placeholderMap: {} as never,
      plans: [],
    });
    vi.mocked(addPlannedTodos).mockResolvedValue([]);

    const r = await respond(input());
    expect(r.kind).toBe('record');
    expect(r.message.role).toBe('record');
    expect(r.message.records).toHaveLength(1);
    expect(r.refreshRecords).toBe(true);
  });

  it('stored + clarifications：把缺信息的问题问出来', async () => {
    vi.mocked(capture).mockResolvedValue({
      status: 'stored',
      records: [{ id: 'r1', title: '有氧运动', domain: 'sport', kind: 'other', level: 'tool', sendMode: 'masked', needsReview: true }],
      clarifications: [
        { field: 'records[0].fields.durationMin', question: '今天的有氧运动做了多久？' },
      ],
      degrade: 'tool',
      latencyMs: 100,
      rejected: [],
      hlc: { ms: 0, c: 0, node: 'local' },
      placeholderMap: {} as never,
      plans: [],
    });
    vi.mocked(addPlannedTodos).mockResolvedValue([]);

    const r = await respond(input());
    expect(r.kind).toBe('record');
    expect(r.message.text).toContain('想确认');
    expect(r.message.text).toContain('今天的有氧运动做了多久？');
  });

  it('stored + plans：文案里带上待办数量', async () => {
    vi.mocked(capture).mockResolvedValue({
      status: 'stored',
      records: [{ id: 'r1', title: '练肩', domain: 'sport', kind: 'lift', level: 'tool', sendMode: 'masked', needsReview: false }],
      clarifications: [],
      degrade: 'tool',
      latencyMs: 100,
      rejected: [],
      hlc: { ms: 0, c: 0, node: 'local' },
      placeholderMap: {} as never,
      plans: ['复习多元分析'],
    });
    vi.mocked(addPlannedTodos).mockResolvedValue([
      { id: 't1', title: '复习多元分析', domain: 'skill', kind: 'skill_practice' },
    ]);

    const r = await respond(input());
    expect(r.message.text).toContain('1 件待办');
  });

  it('planned：生成 AI 文本消息，不刷新 store', async () => {
    vi.mocked(capture).mockResolvedValue({ status: 'planned', plans: ['复习多元分析'] });
    vi.mocked(addPlannedTodos).mockResolvedValue([
      { id: 't1', title: '复习多元分析', domain: 'skill', kind: 'skill_practice' },
    ]);

    const r = await respond(input({ text: '我将要复习多元分析' }));
    expect(r.kind).toBe('planned');
    expect(r.message.role).toBe('ai');
    expect(r.message.text).toContain('复习多元分析');
    expect(r.refreshRecords).toBe(false);
  });

  it('not_a_record：退回普通对话', async () => {
    vi.mocked(capture).mockResolvedValue({ status: 'not_a_record', intent: 'query' });
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '你跑了 3 次', latencyMs: 50 });

    const r = await respond(input({ text: '我跑了几次', mode: 'record' }));
    expect(r.kind).toBe('chat');
    expect(ask).toHaveBeenCalledOnce();
  });

  it('needs_trusted_provider：生成 error 消息', async () => {
    vi.mocked(capture).mockResolvedValue({ status: 'needs_trusted_provider', currentTier: 'semi' });
    const r = await respond(input({ ai: { ...ai, tier: 'semi' } }));
    expect(r.kind).toBe('error');
    expect(r.message.error).toBe(true);
    expect(r.message.text).toContain('信任等级');
  });

  it('解析错误：生成 error 消息，不带异常', async () => {
    vi.mocked(capture).mockResolvedValue({
      status: 'error',
      error: { code: 'parse_failed', message: '没能解析', retryable: false },
    });
    const r = await respond(input());
    expect(r.kind).toBe('error');
    expect(r.message.text).toBe('没能解析');
  });

  it('未配置接入点：直接返回错误，不调 capture', async () => {
    const r = await respond(input({ ai: { ...ai, ready: false, provider: null, error: '没有接入点' } }));
    expect(r.kind).toBe('error');
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('chat 分流', () => {
  it('带问号走 chat，不调 capture', async () => {
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '答', latencyMs: 10 });
    const r = await respond(input({ text: '我去过哪些城市？' }));
    expect(r.kind).toBe('chat');
    expect(capture).not.toHaveBeenCalled();
  });

  it('chat 携带历史 user/assistant 消息', async () => {
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '接着上次说', latencyMs: 10 });
    await respond(
      input({
        text: '那第二次呢？',
        history: [
          { role: 'user', text: '我跑了几次？', at: 1 },
          { role: 'ai', text: '3 次', at: 2 },
          { role: 'record', text: '记下 1 条', records: [{ id: 'r1', title: '练肩', domain: 'sport', kind: 'lift' }], at: 3 },
        ],
      }),
    );
    const call = vi.mocked(ask).mock.calls[0][1];
    expect(call.messages).toEqual([
      { role: 'user', content: '我跑了几次？' },
      { role: 'assistant', content: '3 次' },
      { role: 'user', content: '那第二次呢？' },
    ]);
  });

  it('record 消息转成摘要放进 system，不当作对话消息', async () => {
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '答', latencyMs: 10 });
    await respond(
      input({
        text: '接着说',
        mode: 'chat',
        history: [
          { role: 'record', text: '记下 1 条', records: [{ id: 'r1', title: '练肩', domain: 'sport', kind: 'lift' }], at: 1 },
        ],
      }),
    );
    const call = vi.mocked(ask).mock.calls[0][1];
    expect(call.system).toContain('练肩');
    expect(call.messages).toHaveLength(1); // 只有本次问题
  });

  it('withData=false 时不构建数据上下文', async () => {
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '答', latencyMs: 10 });
    const r = await respond(input({ text: '你好', withData: false }));
    expect(buildScopedContext).not.toHaveBeenCalled();
    expect(r.scope).toBeUndefined();
  });

  it('ask 失败时返回 error 消息', async () => {
    vi.mocked(ask).mockResolvedValue({ ok: false, error: '超时了', latencyMs: 30000 });
    const r = await respond(input({ text: '我去过哪些城市？' }));
    expect(r.kind).toBe('error');
    expect(r.message.error).toBe(true);
    expect(r.message.text).toBe('超时了');
  });

  it('stage 回调：record 报 parsing，chat 报 answering', async () => {
    const stages: string[] = [];
    vi.mocked(capture).mockResolvedValue({ status: 'not_a_record', intent: 'query' });
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '答', latencyMs: 10 });
    await respond(input({ onStage: (s) => stages.push(s) }));
    expect(stages).toEqual(['parsing', 'answering']);
  });
});


describe('日报回看', () => {
  function briefSession(): SessionWithMessages {
    return {
      id: 's1',
      title: 'AI agent 新进展',
      updated_at: '2026-11-24T10:00:00.000Z',
      messages: [
        { role: 'user' as const, text: '最近 AI agent 有什么新进展？', at: 1 },
        {
          role: 'ai' as const,
          text: '最近 Agent 工具链更新，B 站有相关讨论。',
          at: 2,
          sources: [
            { title: 'DeepSeek Harness 预览版', url: 'https://www.bilibili.com/video/BV1', site: 'bilibili.com', publishedAt: null, verdict: '单源待证' },
          ],
          agent: { mode: 'search' as const, queries: ['AI agent'], rounds: 1, searchProvider: 'platform', elapsedMs: 1200 },
        },
      ],
    };
  }

  it('用归档里的联网回答回答，并把来源带上', async () => {
    vi.mocked(listSessionsWithMessages).mockResolvedValue([briefSession()]);
    vi.mocked(ask).mockResolvedValue({ ok: true, text: '日报里【1】提到 Agent 工具链更新。', latencyMs: 5 });

    const r = await respond(input({ text: '根据日报里的内容哪些对我有影响' }));

    expect(r.kind).toBe('chat');
    expect(r.message.sources?.length).toBe(1);

    const args = vi.mocked(ask).mock.calls[0][1] as unknown as {
      system: string;
      messages: Array<{ content: string }>;
    };
    expect(args.system).toContain('日报');
    expect(args.messages[0].content).toContain('日报条目');
    expect(args.messages[0].content).toContain('最近 AI agent 有什么新进展？');
  });

  it('日报为空时说清楚，不硬编', async () => {
    vi.mocked(listSessionsWithMessages).mockResolvedValue([]);

    const r = await respond(input({ text: '今天的日报说了什么？' }));

    expect(r.kind).toBe('chat');
    expect(r.message.text).toContain('日报里还没有内容');
    expect(ask).not.toHaveBeenCalled();
  });
});
