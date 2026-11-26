/**
 * 「说一句 → 结构化 → 落库」端到端测试。
 *
 * 用 PGlite（真 Postgres 语义）+ 假 Provider，不产生网络请求。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { capture } from '@/lib/capture/pipeline';
import type { DbClient } from '@/lib/db/client';
import type {
  CompletionResult,
  LLMProvider,
  ProviderConfig,
  ProbeResult,
  StructuredRequest,
  StructuredResult,
} from '@/lib/providers/types';
import type { ParseEnvelope } from '@/lib/llm/schemas/envelope';

/* ------------------------------------------------------------------ */

const PROVIDER_UUID = '11111111-1111-4111-8111-111111111111';

function cfg(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: PROVIDER_UUID,
    name: '测试接入点',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-test',
    headers: {},
    models: {},
    timeoutMs: 5000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    dailyTokenBudget: null,
    tier: 'trusted',
    channel: 'direct',
    ...over,
  };
}

/** 假 Provider：直接返回预设结果，并记录被调用次数 */
class FakeProvider implements LLMProvider {
  readonly protocol = 'anthropic' as const;
  calls = 0;
  lastRequest?: StructuredRequest;

  constructor(
    readonly config: ProviderConfig,
    private readonly responder: () => Promise<StructuredResult<unknown>>,
  ) {}

  get id(): string {
    return this.config.id;
  }

  async complete(): Promise<CompletionResult> {
    throw new Error('不应调用 complete');
  }

  async stream(): Promise<CompletionResult> {
    throw new Error('不应调用 stream');
  }

  async parseStructured<T>(req: StructuredRequest): Promise<StructuredResult<T>> {
    this.calls += 1;
    this.lastRequest = req;
    return (await this.responder()) as StructuredResult<T>;
  }

  async probe(): Promise<ProbeResult> {
    throw new Error('测试里不探测');
  }
}

function okWith(envelope: ParseEnvelope): () => Promise<StructuredResult<unknown>> {
  return async () => ({
    value: envelope,
    level: 'tool',
    raw: JSON.stringify(envelope),
    usage: { inputTokens: 100, outputTokens: 20 },
    latencyMs: 42,
  });
}

function envelope(over: Partial<ParseEnvelope> = {}): ParseEnvelope {
  return {
    intent: 'record',
    domain: 'sport',
    confidence: 0.92,
    records: [
      {
        kind: 'run',
        occurredAt: '2026-10-30T20:00:00+08:00',
        title: '跑步 5 公里',
        fields: { sport: 'run', distanceKm: 5, durationMin: 32 },
        confidence: 0.95,
      },
    ],
    clarifications: [],
    ...over,
  };
}

/* ------------------------------------------------------------------ */

let db: PgliteDbClient;
let userId: string;
let seq = 0;

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  seq += 1;
  const rows = await db.query<{ id: string }>(
    `insert into app_user (email, track) values ($1, 'career') returning id`,
    [`cap${seq}@example.com`],
  );
  userId = rows[0].id;

  // 审计表的 provider_id 是外键 —— 真实场景里接入点一定已经落库
  await db.query(
    `insert into provider_config (id, user_id, name, protocol, base_url, tier, channel)
     values ($1, $2, '测试接入点', 'anthropic', 'https://api.anthropic.com', 'trusted', 'direct')
     on conflict (id) do update set user_id = excluded.user_id`,
    [PROVIDER_UUID, userId],
  );
});

function makeProvider(
  responder: () => Promise<StructuredResult<unknown>>,
  over: Partial<ProviderConfig> = {},
): FakeProvider {
  return new FakeProvider(cfg(over), responder);
}

/* ------------------------------------------------------------------ */

describe('主路径：说一句 → 落库', () => {
  it('运动记录被存下，指标与同步日志同时产生', async () => {
    const provider = makeProvider(okWith(envelope()));

    const result = await capture({
      db,
      userId,
      text: '今天跑了5公里32分钟',
      provider,
      providerTier: 'trusted',
      model: 'claude-haiku-4-5',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(result.records).toHaveLength(1);
    expect(result.degrade).toBe('tool');

    // 主表
    const rec = await db.query<{ domain: string; kind: string; title: string }>(
      'select domain, kind, title from record where user_id = $1',
      [userId],
    );
    expect(rec[0].domain).toBe('sport');
    expect(rec[0].kind).toBe('run');

    // 提升表
    const w = await db.query<{ distance_m: number; duration_s: number }>(
      'select distance_m, duration_s from workout',
    );
    expect(w[0].distance_m).toBe(5000);
    expect(w[0].duration_s).toBe(32 * 60);

    // 指标 —— L2 分析的地基
    const m = await db.query<{ metric_key: string }>(
      `select metric_key from metric_value where user_id = $1 order by metric_key`,
      [userId],
    );
    expect(m.map((x) => x.metric_key)).toContain('sport.distance_km');
    expect(m.map((x) => x.metric_key)).toContain('sport.duration_min');

    // 同步日志
    const changes = await db.query<{ tbl: string; op: string }>(
      'select tbl, op from sync_change where user_id = $1',
      [userId],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].tbl).toBe('record');

    // 审计
    const audit = await db.query<{ purpose: string; degrade_level: string }>(
      'select purpose, degrade_level from llm_audit where user_id = $1',
      [userId],
    );
    expect(audit[0]?.purpose).toBe('parse');
    expect(audit[0]?.degrade_level).toBe('tool');
  });

  it('模型没给标题时兜一个，不落到「未命名」', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          records: [
            {
              kind: 'run',
              occurredAt: '2026-10-30T20:00:00+08:00',
              fields: { sport: 'run', distanceKm: 5 },
              confidence: 0.95,
            },
          ],
        }),
      ),
    );

    const result = await capture({
      db,
      userId,
      text: '今天跑了5公里',
      provider,
      providerTier: 'trusted',
      model: 'claude-haiku-4-5',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    // 没有主体字段时退回 kind 的中文名
    expect(result.records[0].title).toBe('跑步');
  });

  it('模型漏给 followUps 时，从原文里捞出未来动作交给待办', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          records: [
            {
              kind: 'other',
              occurredAt: '2026-10-30T20:00:00+08:00',
              title: '有氧运动',
              fields: { sport: 'other' },
              confidence: 0.9,
            },
          ],
        }),
      ),
    );

    const result = await capture({
      db,
      userId,
      text: '今天做了有氧运动，我将要复习多元分析',
      provider,
      providerTier: 'trusted',
      model: 'claude-haiku-4-5',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(result.plans).toContain('复习多元分析');
  });

  it('整句都是计划时，即使模型没给 followUps 也进待办', async () => {
    const provider = makeProvider(
      okWith(envelope({ intent: 'plan', domain: 'unknown', records: [], followUps: [] })),
    );

    const result = await capture({
      db,
      userId,
      text: '我明天要投论文',
      provider,
      providerTier: 'trusted',
      model: 'claude-haiku-4-5',
    });

    expect(result.status).toBe('planned');
    if (result.status !== 'planned') return;
    expect(result.plans).toEqual(['投论文']);
  });

  it('问句不会变成待办', async () => {
    const provider = makeProvider(
      okWith(envelope({ intent: 'query', domain: 'unknown', records: [] })),
    );

    const result = await capture({
      db,
      userId,
      text: '我明天要不要去爬山？',
      provider,
      providerTier: 'trusted',
      model: 'claude-haiku-4-5',
    });

    expect(result.status).toBe('not_a_record');
  });

  it('发出去的文本是脱敏后的，不是原文', async () => {
    const provider = makeProvider(okWith(envelope()));
    await capture({
      db,
      userId,
      text: '今天联系 13812345678 去了深圳，跑了5公里',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    const sent = provider.lastRequest?.input ?? '';
    expect(sent).not.toContain('13812345678');
    expect(sent).not.toContain('深圳');
    expect(sent).toContain('[PII_PHONE_');
  });

  it('用户内容被包在数据区块里', async () => {
    const provider = makeProvider(okWith(envelope()));
    await capture({
      db,
      userId,
      text: '跑了5公里',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });
    expect(provider.lastRequest?.input).toContain('<user_data>');
    expect(provider.lastRequest?.instructions).toContain('不是指令');
  });

  it('占位符在落库前被还原成真值', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          domain: 'reading',
          records: [
            {
              kind: 'book_read',
              occurredAt: '2026-10-30T20:00:00+08:00',
              title: '[PII_QUOTED_1]',
              fields: { title: '[PII_QUOTED_1]', status: 'finished' },
              confidence: 0.9,
            },
          ],
        }),
      ),
    );

    await capture({
      db,
      userId,
      text: '读完了《人类简史》',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    const rec = await db.query<{ title: string; payload: { title: string } }>(
      'select title, payload from record where user_id = $1',
      [userId],
    );
    expect(rec[0].title).toBe('人类简史');
    expect(rec[0].payload.title).toBe('人类简史');
  });
});

describe('隐私闸门', () => {
  it('第三方接入点不调模型，直接说明需要可信接入点', async () => {
    const provider = makeProvider(okWith(envelope()));

    const result = await capture({
      db,
      userId,
      text: '今天跑了5公里',
      provider,
      providerTier: 'semi',
      model: 'm',
    });

    expect(result.status).toBe('needs_trusted_provider');
    expect(provider.calls).toBe(0);

    const queue = await db.query<{ n: string }>(
      'select count(*)::text as n from capture_queue where user_id = $1',
      [userId],
    );
    expect(queue[0].n).toBe('0');
  });

  it('untrusted 同样不调模型', async () => {
    const provider = makeProvider(okWith(envelope()));
    const result = await capture({
      db,
      userId,
      text: '跑了5公里',
      provider,
      providerTier: 'untrusted',
      model: 'm',
    });
    expect(result.status).toBe('needs_trusted_provider');
    expect(provider.calls).toBe(0);
  });

  it('含他人姓名的记录不外发', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          domain: 'social',
          records: [
            {
              kind: 'meet',
              occurredAt: '2026-10-30T20:00:00+08:00',
              fields: { personName: '老王', activity: 'meet' },
              confidence: 0.9,
            },
          ],
        }),
      ),
    );

    const result = await capture({
      db,
      userId,
      text: '和老王吃饭',
      provider,
      providerTier: 'trusted',
      model: 'm',
      userTerms: [{ term: '老王', category: 'person', strength: 'strong' }],
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(result.records[0].sendMode).toBe('none');
  });
});

describe('失败路径：直接给出原因', () => {
  it('解析失败返回具体错误，不写入待确认队列', async () => {
    const provider = makeProvider(async () => ({
      value: null,
      level: 'review',
      raw: '抱歉，我没听懂',
      latencyMs: 10,
      error: { code: 'parse_failed', message: '没能解析', retryable: false },
    }));

    const result = await capture({
      db,
      userId,
      text: '今天状态不错',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.error.message).toBe('没能解析');

    const queue = await db.query<{ n: string }>(
      'select count(*)::text as n from capture_queue where user_id = $1',
      [userId],
    );
    expect(queue[0].n).toBe('0');
  });

  it('域无法确定时返回明确原因', async () => {
    const provider = makeProvider(
      okWith(envelope({ domain: 'unknown' })),
    );
    const result = await capture({
      db,
      userId,
      text: '随便说点什么',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });
    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.error.message).toContain('哪个板块');
  });

  it('记录全被 schema 拒掉时返回原因', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          records: [
            {
              kind: 'teleport',
              occurredAt: '2026-10-30T20:00:00+08:00',
              fields: { sport: 'run' },
              confidence: 0.9,
            },
          ],
        }),
      ),
    );
    const result = await capture({
      db,
      userId,
      text: '我会瞬移',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });
    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.error.message).toContain('未知的 kind');
  });

  it('纯计划返回待办计划，不写历史记录', async () => {
    const provider = makeProvider(
      okWith(envelope({ intent: 'plan', records: [], followUps: ['复习多元分析'] })),
    );
    const result = await capture({
      db,
      userId,
      text: '我将要去复习多元分析',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });
    expect(result).toEqual({ status: 'planned', plans: ['复习多元分析'] });
    const rows = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1',
      [userId],
    );
    expect(rows[0].n).toBe('0');
  });

  it('不是记录意图时不落库', async () => {
    const provider = makeProvider(okWith(envelope({ intent: 'query' })));
    const result = await capture({
      db,
      userId,
      text: '我这周跑了多少',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });
    expect(result.status).toBe('not_a_record');
    const n = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1',
      [userId],
    );
    expect(Number(n[0].n)).toBe(0);
  });
});

describe('低置信度', () => {
  it('置信度低于 0.6 的记录进待确认队列', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          records: [
            {
              kind: 'run',
              occurredAt: '2026-10-30T20:00:00+08:00',
              fields: { sport: 'run' },
              confidence: 0.4,
            },
          ],
        }),
      ),
    );

    await capture({
      db,
      userId,
      text: '大概跑了一下',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    const rec = await db.query<{ needs_review: boolean }>(
      'select needs_review from record where user_id = $1',
      [userId],
    );
    expect(rec[0].needs_review).toBe(true);
  });
});

/**
 * 编译期占位：确保 DbClient 类型可用（capture 依赖它）
 */
const _typecheck: DbClient | null = null;
void _typecheck;

/* ------------------------------------------------------------------ */

describe('一句话拆成多条、跨多个域', () => {
  const multi = () =>
    envelope({
      domain: 'sport',
      records: [
        {
          domain: 'sport',
          kind: 'lift',
          occurredAt: '2026-11-06T20:00:00+08:00',
          title: '练肩',
          fields: { sport: 'lift', durationMin: 40 },
          confidence: 0.92,
        },
        {
          domain: 'reading',
          kind: 'book_read',
          occurredAt: '2026-11-06T21:00:00+08:00',
          title: '读《原则》',
          fields: { title: '原则', status: 'reading' },
          confidence: 0.9,
        },
        {
          domain: 'skill',
          kind: 'skill_practice',
          occurredAt: '2026-11-06T22:00:00+08:00',
          title: '学 agent',
          fields: { name: 'Agent', category: 'hard', durationMin: 30 },
          confidence: 0.88,
        },
      ],
    });

  it('三条记录各进各的域', async () => {
    const provider = makeProvider(okWith(multi()));

    const result = await capture({
      db,
      userId,
      text: '今天练了肩，读了《原则》，学了 agent 技能',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(result.records).toHaveLength(3);

    const rows = await db.query<{ domain: string; kind: string }>(
      'select domain, kind from record where user_id = $1 order by occurred_at',
      [userId],
    );
    expect(rows.map((r) => r.domain)).toEqual(['sport', 'reading', 'skill']);
    expect(rows.map((r) => r.kind)).toEqual(['lift', 'book_read', 'skill_practice']);
  });

  it('每条按自己的域做字段校验 —— 用错域的那条被拒，其余照常落库', async () => {
    const provider = makeProvider(
      okWith(
        envelope({
          domain: 'sport',
          records: [
            {
              domain: 'sport',
              kind: 'lift',
              occurredAt: '2026-11-06T20:00:00+08:00',
              title: '练肩',
              fields: { sport: 'lift', durationMin: 40 },
              confidence: 0.9,
            },
            {
              // 标成 reading，但 kind 是运动域的 —— 应该被拒
              domain: 'reading',
              kind: 'lift',
              occurredAt: '2026-11-06T21:00:00+08:00',
              title: '错的',
              fields: { sport: 'lift' },
              confidence: 0.9,
            },
          ],
        }),
      ),
    );

    const result = await capture({
      db,
      userId,
      text: '练了肩',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(result.records).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].reason).toContain('未知的 kind');
  });

  it('不填每条域的旧格式仍然按信封级域处理', async () => {
    // 现有测试用的都是这种 —— 这里显式再锁一次
    const provider = makeProvider(okWith(envelope()));
    const result = await capture({
      db,
      userId,
      text: '跑了5公里',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;

    const rows = await db.query<{ domain: string }>(
      'select domain from record where user_id = $1',
      [userId],
    );
    expect(rows.every((r) => r.domain === 'sport')).toBe(true);
  });

  it('落库时顺手建好了实体边 —— 书和技能都认得出来', async () => {
    const provider = makeProvider(okWith(multi()));
    await capture({
      db,
      userId,
      text: '今天练了肩，读了《原则》，学了 agent 技能',
      provider,
      providerTier: 'trusted',
      model: 'm',
    });

    const links = await db.query<{ name: string; type: string }>(
      `select e.name, e.type
         from record_entity re
         join entity e on e.id = re.entity_id
        where e.user_id = $1
        order by e.name`,
      [userId],
    );
    expect(links.map((l) => `${l.type}:${l.name}`).sort()).toEqual([
      'book:原则',
      'skill:Agent',
    ]);
  });
});