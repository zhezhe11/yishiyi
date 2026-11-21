'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { CollectionView } from './CollectionView';
import { EditionView } from './EditionView';
import { Select } from '@/components/ui/Select';
import { Tabs } from '@/components/ui/Tabs';
import { pickDaily, shouldAutoRefresh } from '@/lib/local/digest-view';
import { rankItems, type CandidateItem } from '@/lib/digest/rank';
import { DIGEST_SKILL } from '@/lib/llm/skills/daily-digest';
import { ask, modelFor } from '@/lib/local/ai';
import { useAi } from '@/components/compare/CompareContext';
import { saveRanking } from '@/lib/db/feeds';
import { deleteEdition, getEdition, listEditions, saveEdition } from '@/lib/db/editions';
import { normalizeEdition } from '@/lib/digest/edition';
import { getSearchConfig } from '@/lib/db/search-config';
import { decryptSecret } from '@/lib/keys/crypto';
import {
  MAX_QUERIES,
  ensureSearchFeed,
  fallbackQueries,
  hitsToItems,
  parseQueryLines,
  searchOne,
} from '@/lib/digest/web';
import { usePrefs } from '@/lib/local/prefs';
import { useAsyncData } from '@/lib/local/use-async';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useStore } from '@/lib/local/store';
import { useToast } from '@/components/ui/toast';
import { useDigest } from './useDigest';
import {
  addFeed,
  addInterest,
  deleteFeed,
  deleteInterest,
  listItems,
  markFeedFetched,
  markRead,
  saveItems,
  setStarred,
  type FeedItemRow,
  type InterestRow,
} from '@/lib/db/feeds';
import { fetchFeed } from '@/lib/feeds/fetch';
import { downloadText } from '@/lib/local/export';

const DOTS = [
  '#5FC7A7',
  '#5FB8E8',
  '#E6B45F',
  '#E4736A',
  '#A8AEE8',
  '#F09A62',
  '#B79CFF',
  '#F092BC',
];

export function DigestView() {
  const { db, userId, add } = useStore();
  const { interests, feeds, items, lastFetchedAt, busy, note, error, refresh, reload } = useDigest();
  const [prefs, setPrefs] = usePrefs();
  const ai = useAi();
  const toast = useToast();
  const [ranking, setRanking] = useState(false);

  /** 内容 / 收藏 —— 收藏单独一处，不混进学习记录 */
  const [view, setView] = useState<'edition' | 'feed' | 'collection'>('edition');
  const [editionDate, setEditionDate] = useState<string | null>(null);
  const editionFileRef = useRef<HTMLInputElement | null>(null);

  const { data: editions, reload: reloadEditions } = useAsyncData(
    `editions:${userId ?? ''}:${editionDate ?? ''}`,
    async () => {
      if (!db || !userId) return { list: [], current: null };
      const list = await listEditions(db, { userId, limit: 60 });
      const date = editionDate ?? list[0]?.date ?? null;
      const current = date ? await getEdition(db, { userId, date }) : null;
      return { list, current };
    },
  );
  const [addingInterest, setAddingInterest] = useState(false);
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [dot, setDot] = useState(DOTS[0]);

  const [feedTo, setFeedTo] = useState<string | null>(null);
  const [feedTitle, setFeedTitle] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [confirmInterest, setConfirmInterest] = useState<string | null>(null);

  /** 收进趋势：先记下要收的那条，等用户写下「跟我有什么关系」 */
  const [collecting, setCollecting] = useState<{ item: FeedItemRow; source: string } | null>(
    null,
  );
  const [implication, setImplication] = useState('');
  const [relevance, setRelevance] = useState(3);
  const [collectBusy, setCollectBusy] = useState(false);

  // 「现在」在挂载后取 —— 预渲染阶段读当前时间会被 Next 拦下
  const { data: nowMs } = useAsyncData('digest-now', async () => Date.now());

  // 打开就更新 / 到点更新：只在本页挂载后判断一次
  const autoRef = useRef(false);
  useEffect(() => {
    if (autoRef.current || busy || feeds.length === 0 || nowMs === null) return;
    autoRef.current = true;
    if (shouldAutoRefresh(prefs.digestRefreshHour, lastFetchedAt, new Date(nowMs))) void refresh();
  }, [busy, feeds.length, lastFetchedAt, nowMs, prefs.digestRefreshHour, refresh]);

  // 「今天」视图：按领域轮转取到用户设定的条数
  const today = useMemo(() => {
    if (nowMs === null) return { items: [], fallback: false };
    const feedToInterest = new Map(feeds.map((f) => [f.id, f.interest_id]));
    return pickDaily(
      items,
      (feedId) => feedToInterest.get(feedId) ?? '',
      prefs.digestLimit,
      new Date(nowMs),
    );
  }, [items, feeds, prefs.digestLimit, nowMs]);

  const dailyByInterest = useMemo(() => {
    const feedToInterest = new Map(feeds.map((f) => [f.id, f.interest_id]));
    const m = new Map<string, FeedItemRow[]>();
    for (const item of today.items) {
      const key = feedToInterest.get(item.feed_id) ?? '';
      const list = m.get(key) ?? [];
      list.push(item);
      m.set(key, list);
    }
    // 精选项置顶：同领域里按分数排，没评分的按时间排在后面
    for (const list of m.values()) {
      list.sort((a, b) => {
        const sa = a.ai_score ?? -1;
        const sb = b.ai_score ?? -1;
        if (sa !== sb) return sb - sa;
        return new Date(b.first_seen_at).getTime() - new Date(a.first_seen_at).getTime();
      });
    }
    return m;
  }, [today.items, feeds]);

  const feedTitleOf = useMemo(
    () => new Map(feeds.map((f) => [f.id, f.title])),
    [feeds],
  );

  /** 让模型给这个领域出几条查询词；模型不可用时用关键词兜底 */
  async function suggestQueries(it: InterestRow): Promise<string[]> {
    const fallback = fallbackQueries(it.name, it.keywords, new Date());
    if (!ai.ready || !ai.provider) return fallback;
    const model = modelFor(ai, 'analyze');
    if (!model) return fallback;

    try {
      const res = await ask(ai, {
        purpose: 'analyze',
        system: '你是信息检索助手。只输出查询词，每行一条，不要编号，不要解释。',
        messages: [
          {
            role: 'user',
            content:
              `方向：${it.name}\n` +
              `关键词：${it.keywords.join('、') || '无'}\n\n` +
              `给出 ${MAX_QUERIES} 条中文搜索查询，用来找最近一周这个方向值得读的文章或视频。查询要具体，不要宽泛。`,
          },
        ],
        maxTokens: 200,
      });
      if (!res.ok) return fallback;
      const qs = parseQueryLines(res.text);
      return qs.length > 0 ? qs : fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * AI 精选：先用搜索服务把真实网页找回来，再对这些候选打分。
   *
   * 搜索是新增的那一半 —— 以前只给已抓到的条目排序，页面上不会多出东西。
   * 内容必须来自搜索引擎返回的真实链接：模型只决定「怎么搜」。
   */
  async function runAiPick() {
    if (!db || !userId || ranking) return;

    if (!ai.ready || !ai.provider) {
      toast.show('先配一个模型接入点 —— 查询词由模型出，兜底也需要它来打分');
      return;
    }
    const model = modelFor(ai, 'analyze');
    if (!model) {
      toast.show('这个接入点没填模型 —— 去「设置 › AI 连接」配一个');
      return;
    }
    if (interests.length === 0) {
      toast.show('还没有领域 —— 先建一个，再精选');
      return;
    }

    // ① 搜索服务是前提：没有它就只能给已有条目排序
    const cfg = await getSearchConfig(db, userId);
    const key = cfg?.api_key_enc ? await decryptSecret(cfg.api_key_enc) : null;
    if (!cfg || !key) {
      toast.show('还没有配搜索服务 —— 去「设置 › 搜索服务」填一个 Key');
      return;
    }

    setRanking(true);
    try {
      const feedToInterest = new Map(feeds.map((f) => [f.id, f.interest_id]));
      let added = 0;
      const problems: string[] = [];

      // ② 每个领域搜一轮，命中的落库
      for (const it of interests) {
        const queries = await suggestQueries(it);
        const feedId = await ensureSearchFeed(db, {
          userId,
          interestId: it.id,
          interestName: it.name,
        });
        feedToInterest.set(feedId, it.id);

        for (const q of queries) {
          const { hits, error } = await searchOne({
            provider: cfg.provider,
            apiKey: key,
            query: q,
            maxResults: cfg.max_results,
          });
          if (error) {
            problems.push(error);
            continue;
          }
          added += await saveItems(db, {
            userId,
            feedId,
            items: hitsToItems(hits),
          });
        }
      }

      // ③ 用刚拿到的全量重新挑今天的候选，再打分
      const fresh = await listItems(db, { userId, limit: 300 });
      const picked = pickDaily(
        fresh,
        (feedId) => feedToInterest.get(feedId) ?? '',
        prefs.digestLimit,
        new Date(),
      );

      const interestOf = new Map(interests.map((i) => [i.id, i]));
      const feedTitle = new Map(feeds.map((f) => [f.id, f.title]));

      const candidates: CandidateItem[] = picked.items.slice(0, 40).map((item) => {
        const it = interestOf.get(feedToInterest.get(item.feed_id) ?? '');
        return {
          id: item.id,
          title: item.title,
          summary: item.summary,
          source: feedTitle.get(item.feed_id) ?? 'AI 检索',
          publishedAt: item.published_at,
          interest: it?.name ?? '',
          keywords: it?.keywords ?? [],
        };
      });

      if (candidates.length === 0) {
        toast.show(problems[0] ?? '这次没搜到新内容 —— 换个关键词或稍后再试');
        return;
      }

      const res = await rankItems({
        provider: ai.provider,
        model,
        items: candidates,
        instructions: DIGEST_SKILL,
      });

      await reload();

      if (!res.ok) {
        toast.show(
          added > 0
            ? `新增 ${added} 条，但打分失败：${res.error ?? '日报已按时间显示'}`
            : (res.error ?? '精选失败'),
        );
        return;
      }

      const n = await saveRanking(db, { userId, ranked: res.items });
      await reload();
      toast.show(
        added > 0 ? `新增 ${added} 条，精选 ${n} 条` : `没有新内容，精选 ${n} 条`,
      );
      if (problems.length > 0) toast.show(problems[0]);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '精选失败');
    } finally {
      setRanking(false);
    }
  }

  async function createInterest() {
    if (!db || !userId || !name.trim()) return;
    await addInterest(db, {
      userId,
      name,
      keywords: keywords
        .split(/[,，、\s]+/)
        .map((k) => k.trim())
        .filter(Boolean),
      dot,
    });
    setName('');
    setKeywords('');
    setAddingInterest(false);
    await reload();
  }

  async function createFeed() {
    if (!db || !userId || !feedTo || !feedUrl.trim()) return;
    setFeedBusy(true);
    setFeedError(null);
    try {
      const { id } = await addFeed(db, {
        userId,
        interestId: feedTo,
        title: feedTitle.trim() || hostOf(feedUrl),
        url: feedUrl.trim(),
      });

      // 立刻试一次 —— 地址写错的话当场就知道，不用等到下次刷新
      try {
        const res = await fetchFeed(feedUrl.trim(), null);
        await saveItems(db, { userId, feedId: id, items: res.items });
        // 记住走通的通道，下次刷新直接用它，省得再撞一遍跨域
        await markFeedFetched(db, { userId, id, via: res.via, error: null });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setFeedError(`源已存下，但第一次取内容失败：${msg}`);
        await markFeedFetched(db, { userId, id, error: msg });
      }

      setFeedTitle('');
      setFeedUrl('');
      setFeedTo(null);
      await reload();
    } finally {
      setFeedBusy(false);
    }
  }

  async function removeInterest(id: string) {
    if (!db || !userId) return;
    await deleteInterest(db, { userId, id });
    setConfirmInterest(null);
    await reload();
  }

  async function removeFeed(id: string) {
    if (!db || !userId) return;
    await deleteFeed(db, { userId, id });
    await reload();
  }

  async function toggleRead(item: FeedItemRow) {
    if (!db || !userId) return;
    await markRead(db, { userId, id: item.id, read: !item.read_at });
    await reload();
  }

  async function toggleStar(item: FeedItemRow) {
    if (!db || !userId) return;
    await setStarred(db, { userId, id: item.id, starred: !item.starred });
    await reload();
  }

  /**
   * 收进「发展趋势」域。
   *
   * 那句「跟我有什么关系」必填 —— 标题和摘要机器都有，但这句只有人有，
   * 而且它才是以后生成叙事时最真的原料。填不了就不收：条目还留在日报里。
   */
  async function saveTrend() {
    if (!collecting || !implication.trim()) return;
    setCollectBusy(true);
    try {
      const { item, source } = collecting;
      await add({
        domain: 'trend',
        kind: 'observation',
        occurredAt: new Date(),
        title: item.title,
        payload: {
          title: item.title,
          scope: 'personal',
          horizon: 'mid',
          status: 'tracking',
          confidence: relevance,
          implication: implication.trim(),
          detail: [
            `来源：${source}`,
            item.author ? `作者：${item.author}` : null,
            item.link,
            item.summary ? `摘要：${item.summary}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });
      setCollecting(null);
      setImplication('');
      setRelevance(3);
      await reload();
    } finally {
      setCollectBusy(false);
    }
  }

  /** 导出订阅配置 —— skill 读的就是这份文件 */
  async function importEditionFile(file: File) {
    if (!db || !userId) return;
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      toast.show('这个文件不是 JSON');
      return;
    }
    const res = normalizeEdition(raw);
    if (!res.ok) {
      toast.show(`读不了这份版面：${res.error}`);
      return;
    }
    await saveEdition(db, { userId, edition: res.edition, source: 'skill' });
    setEditionDate(res.edition.date);
    await reloadEditions();
    toast.show(`已导入 ${res.edition.date} 的版面`);
  }

  async function removeEdition(date: string) {
    if (!db || !userId) return;
    await deleteEdition(db, { userId, date });
    setEditionDate(null);
    await reloadEditions();
    toast.show('已删除这一天的版面');
  }

  function exportConfig() {
    const config = {
      interests: interests.map((it) => ({
        name: it.name,
        keywords: it.keywords,
        dot: it.dot,
        feeds: feeds
          .filter((f) => f.interest_id === it.id)
          .map((f) => ({ title: f.title, url: f.url, ...(f.via ? { via: f.via } : {}) })),
      })),
    };
    downloadText('interests.json', JSON.stringify(config, null, 2), 'application/json');
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>日报</h1>
          <p>按你关心的领域，每天一份学习内容 —— 文章、视频、播客</p>
        </div>
        <div className="actions">
          {view === 'edition' ? (
            <button className="btn btn-primary" onClick={() => editionFileRef.current?.click()}>
              <Icon name="upload" strokeWidth={1.8} />
              导入版面
            </button>
          ) : null}
          {view === 'feed' ? (
            <>
          <button className="btn" onClick={exportConfig} disabled={interests.length === 0}>
            <Icon name="download" strokeWidth={1.8} />
            导出订阅配置
          </button>
          <button className="btn" onClick={() => void refresh()} disabled={busy}>
            <Icon name="expand" strokeWidth={1.8} />
            {busy ? '取内容中…' : '刷新'}
          </button>
          <button className="btn btn-primary" onClick={() => setAddingInterest(true)}>
            <Icon name="plus" strokeWidth={2} />
            领域
          </button>
            </>
          ) : null}
        </div>
      </div>

      <Tabs
        items={[
          { key: 'edition', label: '版面' },
          {
            key: 'feed',
            label: (
              <>
                内容 <span className="num">{items.length}</span>
              </>
            ),
          },
          { key: 'collection', label: '收藏' },
        ]}
        value={view}
        onChange={(k) => setView(k as 'edition' | 'feed' | 'collection')}
      />

      {note ? (
        <div className="digest-note">
          <Icon name="check" strokeWidth={1.9} />
          {note}
        </div>
      ) : null}
      {error ? (
        <div className="digest-note err">
          <Icon name="clock" strokeWidth={1.9} />
          {error}
        </div>
      ) : null}

      {view === 'edition' ? (
        <>
          <input
            ref={editionFileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importEditionFile(f);
            }}
          />
          <EditionView
            edition={editions?.current?.edition ?? null}
            source={editions?.current?.source}
            dates={editions?.list ?? []}
            onPickDate={setEditionDate}
            onImport={() => editionFileRef.current?.click()}
            onDelete={(d) => void removeEdition(d)}
          />
        </>
      ) : null}

      {view === 'feed' ? (
        <div className="digest-settings">
          <label>
            每天显示
            <Select
              ariaLabel="每天显示条数"
              value={String(prefs.digestLimit)}
              onChange={(v) => setPrefs({ digestLimit: Number(v) })}
              options={[
                { value: '5', label: '5 条' },
                { value: '10', label: '10 条' },
                { value: '20', label: '20 条' },
                { value: '999', label: '全部' },
              ]}
            />
          </label>

          <label style={{ marginLeft: 'auto' }}>
            自动更新
            <Select
              ariaLabel="自动更新时间"
              value={prefs.digestRefreshHour === null ? 'open' : String(prefs.digestRefreshHour)}
              onChange={(v) => setPrefs({ digestRefreshHour: v === 'open' ? null : Number(v) })}
              options={[
                { value: 'open', label: '打开时' },
                ...[7, 8, 12, 18, 20, 22].map((h) => ({
                  value: String(h),
                  label: `每天 ${String(h).padStart(2, '0')}:00`,
                })),
              ]}
            />
          </label>

          <button
            className="btn btn-sm"
            onClick={() => void runAiPick()}
            disabled={!ai.ready || ranking || today.items.length === 0}
            title={ai.ready ? '让模型给今天的条目打分并写导读' : '先在设置里配置接入点'}
          >
            {ranking ? '精选ing…' : 'AI 精选'}
          </button>

          <span className="digest-settings-hint">
            {today.fallback ? '今天还没有新内容，先看最近的' : `今天 ${today.items.length} 条`}
          </span>
        </div>
      ) : null}

      {view === 'collection' ? (
        <CollectionView onGoFeed={() => setView('feed')} />
      ) : interests.length === 0 ? (
        <div className="card pad">
          <p style={{ fontSize: 13, color: 'var(--txt-3)', lineHeight: 1.8, marginBottom: 14 }}>
            还没有领域。先定几个你真正在追的方向 —— 比如「Rust」「产品设计」「商业」，
            每个领域下面挂几个 RSS 源，之后每天就有内容了。
          </p>
          <button className="btn btn-primary" onClick={() => setAddingInterest(true)}>
            <Icon name="plus" strokeWidth={2} />
            新建第一个领域
          </button>
        </div>
      ) : (
        interests.map((it) => {
          const list = dailyByInterest.get(it.id) ?? [];
          const feedsOf = feeds.filter((f) => f.interest_id === it.id);
          // 今天视图里这个领域没有内容就不占位置 —— 名额让给了别的领域
          if (view === 'feed' && list.length === 0) return null;
          const unread = list.filter((i) => !i.read_at).length;

          return (
            <div className="card pad" key={it.id} style={{ marginBottom: 16 }}>
              <div className="card-h" style={{ marginBottom: 10 }}>
                <h3>
                  <i
                    style={{
                      display: 'inline-block',
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: it.dot ?? DOTS[0],
                      marginRight: 7,
                    }}
                  />
                  {it.name}
                </h3>
                <span className="sub">
                  {it.keywords.length > 0 ? it.keywords.join(' · ') : '未设关键词'}
                </span>
                <div className="right" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className="badge b-gray">
                    {feedsOf.length} 个源 · {unread} 条未读
                  </span>
                  {confirmInterest === it.id ? (
                    <button
                      className="btn btn-sm"
                      style={{ color: 'var(--red)' }}
                      onClick={() => void removeInterest(it.id)}
                    >
                      确认删除
                    </button>
                  ) : (
                    <button className="btn btn-sm" onClick={() => setConfirmInterest(it.id)}>
                      删除
                    </button>
                  )}
                </div>
              </div>

              {list.length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--txt-3)', marginBottom: 10 }}>
                  今天这个领域没有新内容。挂更多 RSS 源，或把「每天显示」调大一点。
                </p>
              ) : (
                <div className="acts" style={{ margin: '0 -6px 12px' }}>
                  {list.map((item) => (
                    <div className="rec" key={item.id}>
                      <div className="rec-body">
                        <div className="rec-title">
                          <a
                            href={item.link}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: item.read_at ? 'var(--txt-3)' : 'var(--txt)' }}
                          >
                            {item.title}
                          </a>
                          {item.starred ? (
                            <span className="badge b-amber">★</span>
                          ) : null}
                        </div>
                        {item.summary ? (
                          <div className="rec-note">{truncate(item.summary, 96)}</div>
                        ) : null}
                        {item.ai_reason ? (
                          <div className="digest-ai-reason">
                            AI · {item.ai_reason}
                          </div>
                        ) : null}
                        <div className="rec-meta">
                          <span>{feedTitleOf.get(item.feed_id) ?? ''}</span>
                          <span>{when(item)}</span>
                          {item.ai_score !== null ? (
                            <span className="badge b-amber">
                              {Math.round(item.ai_score * 100)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="rec-act">
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setCollecting({
                              item,
                              source: feedTitleOf.get(item.feed_id) ?? '',
                            });
                            setImplication('');
                          }}
                        >
                          收进趋势
                        </button>
                        <button className="btn btn-sm" onClick={() => void toggleRead(item)}>
                          {item.read_at ? '标为未读' : '已读'}
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => void toggleStar(item)}
                          aria-label="收藏"
                        >
                          <Icon name="check" size={12} strokeWidth={1.9} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* 订阅源 */}
              <div className="digest-feeds">
                {feedsOf.map((f) => (
                  <div className="digest-feed" key={f.id}>
                    <i className="dot" />
                    <span className="t">{f.title}</span>
                    <span className="u">{hostOf(f.url)}</span>
                    {f.last_error ? (
                      <span className="badge b-amber" title={f.last_error}>
                        取不到
                      </span>
                    ) : null}
                    <button
                      className="btn btn-sm"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => void removeFeed(f.id)}
                    >
                      删除
                    </button>
                  </div>
                ))}

                {feedTo === it.id ? (
                  <div className="digest-add">
                    <input
                      className="input"
                      placeholder="源名称（留空就用域名）"
                      value={feedTitle}
                      onChange={(e) => setFeedTitle(e.target.value)}
                    />
                    <input
                      className="input"
                      placeholder="RSS 地址"
                      value={feedUrl}
                      onChange={(e) => setFeedUrl(e.target.value)}
                    />
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => void createFeed()}
                      disabled={feedBusy || !feedUrl.trim()}
                    >
                      {feedBusy ? '测试中…' : '添加'}
                    </button>
                    <button className="btn btn-sm" onClick={() => setFeedTo(null)}>
                      取消
                    </button>
                    {feedError ? <span className="digest-err">{feedError}</span> : null}
                  </div>
                ) : (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setFeedTo(it.id);
                      setFeedError(null);
                    }}
                  >
                    <Icon name="plus" size={12} strokeWidth={2} />
                    添加源
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}

      <Modal
        open={collecting !== null}
        title="收进发展趋势"
        width={520}
        onClose={() => setCollecting(null)}
        footer={
          <>
            <span className="hint">写不出来就不收 —— 条目还留在日报里</span>
            <div className="right">
              <button className="btn btn-sm" onClick={() => setCollecting(null)}>
                取消
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void saveTrend()}
                disabled={collectBusy || !implication.trim()}
              >
                {collectBusy ? '收集中…' : '收进趋势'}
              </button>
            </div>
          </>
        }
      >
        <div
          style={{
            fontSize: 13,
            lineHeight: 1.7,
            padding: '9px 12px',
            borderRadius: 8,
            background: 'rgba(95,199,167,.06)',
            marginBottom: 14,
          }}
        >
          {collecting?.item.title}
          {collecting?.source ? (
            <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 3 }}>
              {collecting.source}
            </div>
          ) : null}
        </div>

        <label style={{ fontSize: 12, color: 'var(--txt-2)' }}>
          跟你有什么关系？<span style={{ color: 'var(--red)' }}>（必填）</span>
        </label>
        <textarea
          className="input"
          rows={3}
          style={{ marginTop: 6 }}
          placeholder="比如：正在做的那个项目正好卡在这儿，这篇给了个新思路"
          value={implication}
          onChange={(e) => setImplication(e.target.value)}
        />

        <label style={{ fontSize: 12, color: 'var(--txt-2)', marginTop: 14, display: 'block' }}>
          相关度
        </label>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              onClick={() => setRelevance(n)}
              style={{
                width: 30,
                height: 26,
                borderRadius: 6,
                border: `1px solid ${relevance === n ? 'rgba(95,199,167,.5)' : 'var(--line)'}`,
                background: relevance === n ? 'rgba(95,199,167,.1)' : 'var(--bg-elev)',
                color: 'var(--txt-2)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {n}
            </button>
          ))}
        </div>
      </Modal>

      <Modal
        open={addingInterest}
        title="新建兴趣领域"
        onClose={() => setAddingInterest(false)}
        footer={
          <>
            
            <div className="right">
              <button className="btn btn-sm" onClick={() => setAddingInterest(false)}>
                取消
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void createInterest()}
                disabled={!name.trim()}
              >
                创建
              </button>
            </div>
          </>
        }
      >
        <label style={{ fontSize: 12, color: 'var(--txt-2)' }}>领域名称</label>
        <input
          className="input"
          style={{ marginTop: 6 }}
          placeholder="比如：Rust、产品设计、商业"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <label style={{ fontSize: 12, color: 'var(--txt-2)', marginTop: 14, display: 'block' }}>
          关键词（逗号分隔，可留空）
        </label>
        <input
          className="input"
          style={{ marginTop: 6 }}
          placeholder="所有权、异步、生命周期"
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
        />

        <label style={{ fontSize: 12, color: 'var(--txt-2)', marginTop: 14, display: 'block' }}>
          颜色
        </label>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          {DOTS.map((c) => (
            <button
              key={c}
              aria-label={`颜色 ${c}`}
              onClick={() => setDot(c)}
              style={{
                width: 20,
                height: 20,
                borderRadius: '50%',
                background: c,
                border: dot === c ? '2px solid var(--txt)' : '2px solid transparent',
                cursor: 'pointer',
              }}
            />
          ))}
        </div>
      </Modal>
    </>
  );
}

/* ------------------------------------------------------------------ */

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 40);
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function when(item: FeedItemRow): string {
  const t = item.published_at
    ? new Date(item.published_at).getTime()
    : new Date(item.first_seen_at).getTime();
  const diff = Date.now() - t;
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} 分钟前`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)} 天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export type { InterestRow };
