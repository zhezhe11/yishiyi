/**
 * 平台 cookie 的存放与读取（服务端）。
 *
 * 为什么要 cookie：B站、微博、知乎对没有浏览器 cookie 的请求会直接风控
 * （B站返回 HTTP 412）。这不是「登录」才需要——一份普通的 buvid 就够挡掉大半。
 *
 * 存放位置：
 *   · Web 自托管 / 开发：<项目根>/.data/sources-cookies.json
 *   · 桌面端：由 Electron 主进程把文件放在 userData 目录，并通过 SOURCES_COOKIE_FILE 指过来
 *
 * 文件形如：{ "bilibili": "buvid3=...; b_nut=...", "zhihu": "z_c0=..." }
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { CookieMap, PlatformId } from './types';

/** 默认路径：项目根的 .data/ —— 已在 .gitignore 里 */
export function cookieFilePath(): string {
  return (
    process.env.SOURCES_COOKIE_FILE ??
    path.join(process.cwd(), '.data', 'sources-cookies.json')
  );
}

const IDS: PlatformId[] = ['bilibili', 'weibo', 'zhihu'];

export async function readCookies(): Promise<CookieMap> {
  try {
    const raw = await readFile(cookieFilePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: CookieMap = {};
    for (const id of IDS) {
      const v = parsed[id];
      if (typeof v === 'string' && v.trim()) out[id] = v.trim();
    }
    return out;
  } catch {
    // 没有文件、读不了、不是 JSON —— 都当作「没配 cookie」
    return {};
  }
}

export async function writeCookies(map: CookieMap): Promise<void> {
  const file = cookieFilePath();
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(map, null, 2), 'utf-8');
}

/** 给设置页展示用 —— 只说「有没有」，不返回 cookie 本身 */
export async function cookieStatus(): Promise<Record<PlatformId, boolean>> {
  const map = await readCookies();
  return {
    bilibili: Boolean(map.bilibili),
    // HN 不需要登录，永远 false —— 留着是为了类型完整
    hackernews: false,
    weibo: Boolean(map.weibo),
    zhihu: Boolean(map.zhihu),
  };
}
