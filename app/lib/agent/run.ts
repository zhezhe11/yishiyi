/**
 * 联网 agent 的一次回合：规划 → 检索 → 核验 →（深度再补一轮）→ 综述。
 *
 * 不用原生 tool calling：用户配的多是第三方中转站，tools 支持参差，
 * 而结构化输出已有跨 provider 的降级链。轮数由我们控制，预算也就能兜住。
 */

import { ask, explainModelError, modelFor, type AiContext } from '@/lib/local/ai';
import { appendAudit } from '@/lib/db/audit';
import { getSearchConfig } from '@/lib/db/search-config';
import { decryptSecret } from '@/lib/keys/crypto';
import { buildScopedContext } from '@/lib/local/scoped-context';
import type { DbClient } from '@/lib/db/client';
import type { ChatMessage } from '@/lib/db/ai-sessions';
import type { RecordRow } from '@/lib/db/records';
import type { Prefs } from '@/lib/local/prefs';
import { planFollowup, planTurn } from './plan';
import {
  ANSWER_INSTRUCTIONS,
  DEEP_INSTRUCTIONS,
  HOT_INSTRUCTIONS,
  buildEvidence,
} from './prompts';
import { runQueries } from './search';
import { isRemote } from '@/lib/data/remote';
import { fetchSearchMeta } from '@/lib/search/remote';
import type { SearchProvider } from '@/lib/search/client';
import { runWatch, watchAction } from './watch';
import { searchGithub, wantsGithub } from './trends';
import { toSearchHits, wantsBilibili } from './platforms';
import { platformSearch } from '@/lib/sources/client';
import { assess, pickSources } from './verify';
import type { AgentMode, AgentProgress, AgentSource } from './types';

export interface AgentTurnInput {
  db: DbClient;
  userId: string;
  ai: AiContext;
  records: RecordRow[];
  text: string;
  history: ChatMessage[];
  prefs: Prefs;
  withData: boolean;
  /** 用户手动选了「研究」 */
  forcedDeep?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: AgentProgress) => void;
}

export interface AgentTurnResult {
  ok: boolean;
  message: ChatMessage;
}

/** 只保留真实存在的引用编号 —— 模型偶尔会写出 [12] 这种不存在的来源 */
export function stripUnknownCitations(text: string, count: number): string {
  return text.replace(/\[(\d{1,2})\]/g, (m, n: string) => {
    const i = Number(n);
    return i >= 1 && i <= count ? m : '';
  });
}

export async function runAgent(input: AgentTurnInput): Promise<AgentTurnResult> {
  const started = Date.now();
  const fail = (text: string): AgentTurnResult => ({
    ok: false,
    message: { role: 'ai', text, error: true, at: Date.now() },
  });

  if (!input.ai.provider) {
    return fail(input.ai.error ?? '还没有可用的模型接入点。');
  }
  const provider = input.ai.provider;
  const model = modelFor(input.ai, 'analyze') ?? modelFor(input.ai, 'parse');
  if (!model) return fail('接入点里没有可用的模型名。');

  /* 搜索服务 —— 没配就直接说清楚，别假装已经查过 */
  const remoteSearch = isRemote(input.db);
  let searchProvider: SearchProvider;
  let searchMax: number;
  let apiKey = '';
  if (remoteSearch) {
    const meta = await fetchSearchMeta();
    if (!meta.configured) {
      return fail(
        '还没配联网搜索。去「设置 › 联网搜索」填一个 Key（Tavily / Brave / Serper 都行），配好后我就能在提问时实时查外部资料。',
      );
    }
    searchProvider = meta.provider;
    searchMax = meta.maxResults;
  } else {
    const cfg = await getSearchConfig(input.db, input.userId);
    const key = cfg?.api_key_enc ? await decryptSecret(cfg.api_key_enc) : null;
    if (!cfg || !key) {
      return fail(
        '还没配联网搜索。去「设置 › 联网搜索」填一个 Key（Tavily / Brave / Serper 都行），配好后我就能在提问时实时查外部资料。',
      );
    }
    searchProvider = cfg.provider;
    searchMax = cfg.max_results;
    apiKey = key;
  }

  /* 总预算：深度 120s，普通 60s；用户取消优先 */
  const budget = new AbortController();
  const onUserAbort = () => budget.abort();
  input.signal?.addEventListener('abort', onUserAbort);
  const timer = setTimeout(() => budget.abort(), input.forcedDeep ? 120_000 : 60_000);
  const signal = budget.signal;

  const historyMessages = input.history
    .filter((m) => m.role === 'user' || m.role === 'ai')
    .slice(-4)
    .map((m) => ({
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.text.slice(0, 400),
    }));

  try {
    input.onProgress?.({ stage: 'planning', found: 0, round: 1 });
    const plan = await planTurn({
      provider,
      model,
      text: input.text,
      history: historyMessages,
      forcedMode: input.forcedDeep ? 'deep' : undefined,
      signal,
    });
    const mode: AgentMode = input.forcedDeep ? 'deep' : plan.mode;

    /* 跟踪清单：增/删/查都不需要综述，直接确定性回答 */
    if (mode === 'watch' || watchAction(input.text)) {
      const cmd = watchAction(input.text);
      const w = await runWatch({
        db: input.db,
        userId: input.userId,
        text: input.text,
        topic: plan.topic,
        action: cmd === 'remove' ? 'none' : cmd === 'check' ? 'check' : plan.watchAction ?? 'none',
        provider: searchProvider,
        apiKey,
        maxResults: searchMax,
        remote: remoteSearch,
        signal,
        onFound: (found) => input.onProgress?.({ stage: 'searching', found, round: 1 }),
      });
      return {
        ok: true,
        message: {
          role: 'ai',
          text: w.text,
          at: Date.now(),
          sources: w.sources.map((s) => ({
            title: s.title,
            url: s.url,
            site: s.site,
            publishedAt: s.publishedAt,
            verdict: s.verdict,
            heat: s.heat,
          })),
          agent: {
            mode: 'watch',
            queries: w.queries,
            rounds: 1,
            searchProvider,
            elapsedMs: Date.now() - started,
          },
        },
      };
    }

    let sources: AgentSource[] = [];
    let rounds = 0;
    let queries = [...plan.queries];

    /* 第一轮 */
    if (queries.length > 0) {
      input.onProgress?.({ stage: 'searching', found: 0, round: 1 });
      queries = queries.slice(0, 6);

      // 通用搜索与平台原生检索并行 —— 平台那一路失败也不影响通用搜索
      const topic = plan.queries[0] ?? input.text.slice(0, 40);
      const platformP =
        wantsBilibili(input.text, mode) && !signal.aborted
          ? platformSearch({ platform: 'bilibili', query: topic, limit: 5 })
          : Promise.resolve([]);

      const [r1, biliHits] = await Promise.all([
        runQueries({
          provider: searchProvider,
          apiKey,
          queries,
          maxResults: searchMax,
          remote: remoteSearch,
          signal,
        }),
        platformP,
      ]);

      const githubHits =
        mode === 'hot' && wantsGithub(input.text) && !signal.aborted
          ? await searchGithub({
              query: topic,
              days: 14,
              limit: 5,
              signal,
            }).catch(() => [])
          : [];

      rounds = 1;
      sources = assess([...toSearchHits(biliHits), ...githubHits, ...r1.hits]);
      input.onProgress?.({ stage: 'verifying', found: sources.length, round: 1 });
    }

    /* 深度模式：补一轮 */
    if (mode === 'deep' && !signal.aborted) {
      const more = await planFollowup({
        provider,
        model,
        text: input.text,
        titles: sources.slice(0, 6).map((s) => s.title),
        signal,
      });
      const extra = more.filter((q) => !queries.includes(q));
      if (extra.length > 0) {
        input.onProgress?.({ stage: 'searching', found: sources.length, round: 2 });
        const r2 = await runQueries({
          provider: searchProvider,
          apiKey,
          queries: extra,
          maxResults: searchMax,
          remote: remoteSearch,
          signal,
        });
        rounds = 2;
        queries = [...queries, ...extra];
        const merged = new Map(sources.map((s) => [s.url, s]));
        for (const s of assess(r2.hits)) if (!merged.has(s.url)) merged.set(s.url, s);
        // 重新做一次交叉印证（合并后的集合）
        sources = assess(
          [...merged.values()].map((s) => ({
            title: s.title,
            url: s.url,
            snippet: s.snippet,
            publishedAt: s.publishedAt,
            heat: s.heat,
          })),
        );
        input.onProgress?.({ stage: 'verifying', found: sources.length, round: 2 });
      }
    }

    if (signal.aborted && sources.length === 0) {
      return { ok: false, message: { role: 'ai', text: '已取消。', error: false, at: Date.now() } };
    }

    const picked = pickSources(sources, 8);

    if (picked.length === 0) {
      return fail(
        '这次没有搜到可用的来源。可以换个说法，或者检查一下搜索服务的额度。',
      );
    }

    /* 综述 */
    input.onProgress?.({ stage: 'answering', found: picked.length, round: rounds });
    const instructions =
      mode === 'deep' ? DEEP_INSTRUCTIONS : mode === 'hot' ? HOT_INSTRUCTIONS : ANSWER_INSTRUCTIONS;

    const scope = input.withData
      ? buildScopedContext({
          records: input.records,
          tier: input.ai.tier,
          providerId: input.ai.provider?.config.id ?? 'local',
          thirdPartyNamePolicy: input.prefs.thirdPartyNamePolicy,
          aggregatePsychState: input.prefs.aggregatePsychState,
        })
      : null;

    const systemParts = [instructions];
    if (scope) systemParts.push(`\n\n用户自己的背景（只读，按需引用）：\n${scope.text}`);

    const evidence = buildEvidence(picked);
    const res = await ask(input.ai, {
      purpose: 'analyze',
      system: systemParts.join(''),
      messages: [
        ...historyMessages,
        { role: 'user', content: `问题：${input.text}\n\n来源：\n${evidence}` },
      ],
      maxTokens: 2400,
      timeoutMs: 45_000,
      signal,
    });

    await appendAudit(input.db, {
      userId: input.userId,
      purpose: 'analyze',
      providerId: input.ai.provider?.config.id ?? null,
      providerName: input.ai.providerName || '未命名接入点',
      providerTier: input.ai.tier,
      mode: scope ? scope.mode : 'none',
      recordCount: scope?.included ?? 0,
      inputTokens: res.ok ? res.usage?.inputTokens ?? null : null,
      outputTokens: res.ok ? res.usage?.outputTokens ?? null : null,
      latencyMs: res.latencyMs,
      degradeLevel: 'tool',
      maskedCounts: scope?.maskedCounts ?? undefined,
    }).catch(() => undefined);

    const text = res.ok
      ? stripUnknownCitations(res.text, picked.length)
      : `${explainModelError(res.error, model)}\n\n检索到的来源仍在下面，可以直接点开查看。`;

    const message: ChatMessage = {
      role: 'ai',
      text,
      error: !res.ok,
      at: Date.now(),
      sources: picked.map((s) => ({
        title: s.title,
        url: s.url,
        site: s.site,
        publishedAt: s.publishedAt,
        verdict: s.verdict,
        heat: s.heat,
      })),
      agent: {
        mode,
        queries,
        rounds,
        searchProvider,
        elapsedMs: Date.now() - started,
      },
    };

    return { ok: res.ok, message };
  } catch (err) {
    if (signal.aborted) {
      return { ok: false, message: { role: 'ai', text: '已取消。', error: false, at: Date.now() } };
    }
    return fail(err instanceof Error ? err.message : '检索过程中出错了。');
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onUserAbort);
  }
}
