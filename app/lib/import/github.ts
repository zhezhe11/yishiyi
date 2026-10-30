/**
 * GitHub 导入器（§29.3）。
 *
 * 选 GitHub 而不是 Strava 作为第一个官方 API 导入器，理由：
 *   · 只需要一个 Personal Access Token，和现有 BYOK 的位置一模一样
 *   · Strava 要 OAuth 授权回调，没有 UI 走不通
 *   · GitHub 同时喂两个域：作品（仓库）+ 技能（语言）
 *
 * 基线敏感度 S3 —— commit message 与仓库名里可能有客户名或内部系统名（§24.6）。
 */

import { emptyResult, type ImportedEntity, type Importer, type ImportedLink, type ImportResult } from './types';
import { bumpSkip } from './types';

export interface GitHubImportInput {
  token: string;
  /** 只导入指定仓库（full_name），默认全部 */
  repos?: string[];
  /** 最多导入多少个仓库，默认 30 */
  maxRepos?: number;
  /** 是否额外拉每个仓库的语言构成（每个仓库多一次请求） */
  includeLanguages?: boolean;
  /** 只导入在该日期之后推送过的仓库 */
  since?: string;
  /** 企业版地址，默认 https://api.github.com */
  apiBase?: string;
  fetchImpl?: typeof fetch;
}

export const githubImporter: Importer = {
  id: 'github',
  name: 'GitHub',
  baseLevel: 'S3',
  thirdPartyRisk: 'possible',
  note: '仓库名与提交信息里可能含客户名或内部系统名，默认按「敏感」处理',
};

interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  private: boolean;
  fork: boolean;
  archived: boolean;
  language: string | null;
  pushed_at: string | null;
  updated_at: string | null;
  created_at: string | null;
  owner?: { login?: string };
}

const DEFAULT_API = 'https://api.github.com';

export async function importFromGitHub(
  input: GitHubImportInput,
): Promise<ImportResult> {
  const result = emptyResult();
  const apiBase = (input.apiBase ?? DEFAULT_API).replace(/\/+$/, '');
  const doFetch = input.fetchImpl ?? fetch;
  const maxRepos = input.maxRepos ?? 30;
  const includeLanguages = input.includeLanguages ?? true;

  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${input.token}`,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'growth-assistant',
  };

  const get = async <T>(path: string): Promise<T> => {
    const res = await doFetch(`${apiBase}${path}`, { headers });
    if (res.status === 401) {
      throw new Error('GitHub Token 无效或已过期');
    }
    if (res.status === 403 || res.status === 429) {
      throw new Error('GitHub 接口被限流或没有权限，请稍后再试');
    }
    if (!res.ok) {
      throw new Error(`GitHub 接口返回 ${res.status}`);
    }
    return (await res.json()) as T;
  };

  // 先确认 token 可用，顺便拿到登录名（用于提示，不落库）
  const me = await get<{ login: string }>('/user');

  const query = new URLSearchParams({
    per_page: String(Math.min(maxRepos, 100)),
    sort: 'pushed',
    direction: 'desc',
    affiliation: 'owner,collaborator',
  });
  const repos = await get<GitHubRepo[]>(`/user/repos?${query.toString()}`);

  const wanted = input.repos && input.repos.length > 0
    ? new Set(input.repos.map((r) => r.toLowerCase()))
    : null;
  const sinceTime = input.since ? new Date(input.since).getTime() : null;

  let processed = 0;
  for (const repo of repos) {
    if (processed >= maxRepos) break;
    if (wanted && !wanted.has(repo.full_name.toLowerCase())) continue;
    if (repo.fork || repo.archived) {
      bumpSkip(result.stats, '跳过 fork 或已归档的仓库');
      result.stats.total += 1;
      continue;
    }
    if (sinceTime !== null) {
      const t = repo.pushed_at ? new Date(repo.pushed_at).getTime() : 0;
      if (t < sinceTime) continue;
    }

    processed += 1;
    result.stats.total += 1;

    const occurredAt = repo.pushed_at ?? repo.updated_at ?? repo.created_at;
    if (!occurredAt) {
      bumpSkip(result.stats, '缺少时间信息');
      continue;
    }

    result.records.push({
      domain: 'work',
      kind: 'project',
      occurredAt,
      title: repo.name,
      fields: {
        title: repo.name,
        workType: 'project',
        url: repo.html_url,
        visible: !repo.private,
        ...(repo.description ? { detail: repo.description } : {}),
      },
      sourceRef: `github:repo:${repo.id}`,
    });
    result.stats.imported += 1;

    // 项目实体 —— 作为技能的证据来源
    result.entities.push({
      type: 'project',
      name: repo.name,
      attrs: { url: repo.html_url, private: repo.private },
    });

    const languages = includeLanguages
      ? await fetchLanguages(get, repo.full_name, result)
      : repo.language
        ? { [repo.language]: 1 }
        : {};

    const total = Object.values(languages).reduce((a, b) => a + b, 0);
    for (const [lang, bytes] of Object.entries(languages)) {
      result.entities.push({ type: 'skill', name: lang });
      result.links.push({
        from: { type: 'project', name: repo.name },
        to: { type: 'skill', name: lang },
        rel: 'evidence',
        weight: total > 0 ? Math.max(0.01, Math.round((bytes / total) * 100) / 100) : 0.5,
        occurredAt,
      } satisfies ImportedLink);
    }
  }

  if (processed === 0) {
    result.warnings.push({
      reason: `账号 ${me.login} 下没有符合条件的仓库`,
    });
  }

  // 去重：同一语言在多个仓库出现时只保留一条实体
  result.entities = dedupeEntities(result.entities);

  return result;
}

async function fetchLanguages(
  get: <T>(path: string) => Promise<T>,
  fullName: string,
  result: ImportResult,
): Promise<Record<string, number>> {
  try {
    return await get<Record<string, number>>(`/repos/${fullName}/languages`);
  } catch (err) {
    // 语言接口失败不影响主流程 —— 每个仓库多一次请求，本来就可能被限流
    result.warnings.push({
      sourceRef: fullName,
      reason: `拉取语言构成失败：${err instanceof Error ? err.message : String(err)}`,
    });
    return {};
  }
}

function dedupeEntities(entities: ImportedEntity[]): ImportedEntity[] {
  const seen = new Map<string, ImportedEntity>();
  for (const e of entities) {
    const key = `${e.type}:${e.name.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, e);
  }
  return [...seen.values()];
}

/**
 * 从仓库名猜领域？不做。
 * 猜错比不猜更糟 —— 用户可以在预览页手动改。
 */
export function githubImporterOf(): Importer {
  return githubImporter;
}