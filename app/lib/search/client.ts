/**
 * 搜索服务适配 —— Tavily / Brave / Serper。
 *
 * 三家形状不同，但都返回「标题 + 链接 + 摘要」，所以收成一个 `SearchHit`。
 * 请求构造与响应解析是纯函数，能单独测；真正发请求的那层只做 fetch + 超时。
 */

export type SearchProvider = 'tavily' | 'brave' | 'serper';

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  /** 发布时间（毫秒）。拿不到就是 null —— 不猜 */
  publishedAt: number | null;
  /** 平台原生热度（播放、赞同…）。通用搜索没有，就留空 */
  heat?: { label: string; value: number } | null;
}

export interface SearchRequest {
  url: string;
  init: RequestInit;
}

export const SEARCH_PROVIDERS: Array<{
  id: SearchProvider;
  label: string;
  /** 去哪里申请 Key */
  signup: string;
  note: string;
}> = [
  {
    id: 'tavily',
    label: 'Tavily',
    signup: 'https://tavily.com',
    note: '为 AI 设计的搜索 API，每月有免费额度',
  },
  {
    id: 'brave',
    label: 'Brave Search',
    signup: 'https://brave.com/search/api/',
    note: '独立索引，有免费档，需要绑卡',
  },
  {
    id: 'serper',
    label: 'Serper',
    signup: 'https://serper.dev',
    note: 'Google 结果的代理，按次计费',
  },
];

/** 只看最近几天的内容 —— 日报要的是新的 */
const FRESH_DAYS = 7;

/* ------------------------------------------------------------------ */
/* 请求构造                                                             */
/* ------------------------------------------------------------------ */

export function buildSearchRequest(
  provider: SearchProvider,
  apiKey: string,
  query: string,
  maxResults = 5,
): SearchRequest {
  switch (provider) {
    case 'tavily':
      return {
        url: 'https://api.tavily.com/search',
        init: {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: maxResults,
            search_depth: 'basic',
            days: FRESH_DAYS,
          }),
        },
      };

    case 'brave':
      return {
        url: `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(
          query,
        )}&count=${maxResults}&freshness=pw`,
        init: {
          method: 'GET',
          headers: {
            accept: 'application/json',
            'X-Subscription-Token': apiKey,
          },
        },
      };

    case 'serper':
      return {
        url: 'https://google.serper.dev/search',
        init: {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-API-KEY': apiKey,
          },
          body: JSON.stringify({
            q: query,
            num: maxResults,
            tbs: `qdr:d${FRESH_DAYS}`,
          }),
        },
      };
  }
}

/* ------------------------------------------------------------------ */
/* 响应解析                                                             */
/* ------------------------------------------------------------------ */

export function parseSearchResponse(
  provider: SearchProvider,
  body: unknown,
): SearchHit[] {
  if (!body || typeof body !== 'object') return [];
  const root = body as Record<string, unknown>;

  if (provider === 'tavily') {
    return mapResults(root.results, (o) => ({
      title: str(o, 'title'),
      url: str(o, 'url'),
      snippet: str(o, 'content'),
      publishedAt: iso(o, 'published_date'),
    }));
  }

  if (provider === 'brave') {
    const web = root.web as Record<string, unknown> | undefined;
    return mapResults(web?.results, (o) => ({
      title: str(o, 'title'),
      url: str(o, 'url'),
      snippet: str(o, 'description'),
      // brave 有两个时间字段：page_age 是 ISO，age 是「2 days ago」这种
      publishedAt: iso(o, 'page_age'),
    }));
  }

  return mapResults(root.organic, (o) => ({
    title: str(o, 'title'),
    url: str(o, 'link'),
    snippet: str(o, 'snippet'),
    publishedAt: null,
  }));
}

function mapResults(
  raw: unknown,
  pick: (o: Record<string, unknown>) => SearchHit,
): SearchHit[] {
  if (!Array.isArray(raw)) return [];
  const out: SearchHit[] = [];
  for (const one of raw) {
    if (!one || typeof one !== 'object') continue;
    const hit = pick(one as Record<string, unknown>);
    if (hit.title && hit.url) out.push(hit);
  }
  return out;
}

function str(o: Record<string, unknown>, key: string): string {
  const v = o[key];
  return typeof v === 'string' ? stripTags(v).trim() : '';
}

function iso(o: Record<string, unknown>, key: string): number | null {
  const v = o[key];
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** 搜索结果里的标题偶尔带高亮标签 */
function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
}

/* ------------------------------------------------------------------ */
/* 发请求                                                               */
/* ------------------------------------------------------------------ */

export interface RunSearchArgs {
  provider: SearchProvider;
  apiKey: string;
  query: string;
  maxResults?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function runSearch(args: RunSearchArgs): Promise<SearchHit[]> {
  const req = buildSearchRequest(
    args.provider,
    args.apiKey,
    args.query,
    args.maxResults ?? 5,
  );

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), args.timeoutMs ?? 20_000);
  const onAbort = () => ctrl.abort();
  args.signal?.addEventListener('abort', onAbort);

  let res: Response;
  try {
    res = await fetch(req.url, { ...req.init, signal: ctrl.signal });
  } catch (err) {
    throw new Error(fetchFailure(err));
  } finally {
    clearTimeout(timer);
    args.signal?.removeEventListener('abort', onAbort);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`搜索服务返回 HTTP ${res.status}${text ? `：${text.slice(0, 120)}` : ''}`);
  }

  return parseSearchResponse(args.provider, await res.json().catch(() => null));
}

/** 单条查询，失败不抛 —— 多路检索时不能因为一条失败就整体失败 */
export async function searchOne(
  args: RunSearchArgs,
): Promise<{ hits: SearchHit[]; error: string | null }> {
  try {
    return { hits: await runSearch(args), error: null };
  } catch (err) {
    return { hits: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 浏览器里 fetch 失败一律是 TypeError，分不出跨域还是别的原因。
 * 这里说清楚可能是什么，并给出下一步。
 */
function fetchFailure(err: unknown): string {
  if (err instanceof Error && err.name === 'AbortError') return '搜索超时';
  if (err instanceof Error && err.name === 'TypeError') {
    return '搜索服务连不上：可能是浏览器跨域被拦，也可能 Key 无效或地址不可达';
  }
  return err instanceof Error ? err.message : String(err);
}
