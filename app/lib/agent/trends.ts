/**
 * 热点补充源。
 *
 * GitHub 的搜索 API 允许浏览器跨域，直接在这里取；B 站等没有稳定跨域接口的，
 * 用搜索服务加 site: 限定去问 —— 不为了一个榜单去开服务端路由，
 * 静态导出（Electron / Android）也就不会因此挂掉。
 */

import type { SearchHit } from '@/lib/search/client';

export interface GithubTrendArgs {
  /** 主题关键词，比如 "rust async" */
  query: string;
  /** 只看最近几天新建的仓库 */
  days?: number;
  limit?: number;
  signal?: AbortSignal;
}

export async function searchGithub(args: GithubTrendArgs): Promise<SearchHit[]> {
  const q = args.query.trim();
  if (!q) return [];
  const since = new Date(Date.now() - (args.days ?? 14) * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const url =
    'https://api.github.com/search/repositories' +
    `?q=${encodeURIComponent(`${q} created:>${since}`)}` +
    `&sort=stars&order=desc&per_page=${Math.min(args.limit ?? 5, 10)}`;

  const res = await fetch(url, {
    headers: { accept: 'application/vnd.github+json' },
    signal: args.signal,
  });

  if (!res.ok) {
    if (res.status === 403 || res.status === 429) {
      throw new Error('GitHub 搜索被限流了，稍后再试。');
    }
    throw new Error(`GitHub 返回 HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    items?: Array<{
      full_name?: string;
      html_url?: string;
      description?: string | null;
      stargazers_count?: number;
      created_at?: string;
    }>;
  };

  return (json.items ?? [])
    .filter((r) => r.full_name && r.html_url)
    .map((r) => {
      const stars = r.stargazers_count ?? 0;
      return {
        title: r.full_name!,
        url: r.html_url!,
        snippet: `${stars} ⭐${r.description ? ` · ${r.description}` : ''}`,
        publishedAt: r.created_at ? new Date(r.created_at).getTime() : null,
      };
    });
}

/** 问的是不是代码/开源一类 —— 只有这类才去 GitHub 找热点 */
export function wantsGithub(text: string): boolean {
  return /(开源|代码|编程|框架|仓库|github|repo|库|sdk|模型|ai|agent|rust|python|typescript|go\b)/i.test(
    text,
  );
}

/** B 站等平台没有稳定跨域接口，用搜索服务的站点限定去问 */
export function siteQueries(topic: string, sites: string[]): string[] {
  return sites.map((site) => `${topic} site:${site}`.slice(0, 60));
}
