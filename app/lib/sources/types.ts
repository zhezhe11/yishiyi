/**
 * 平台原生检索 —— 共用类型。
 *
 * 和通用搜索的区别：这里拿到的是**平台自己公布的热度**（播放、赞同、转发），
 * 不是搜索排序。这些接口浏览器调不了（跨域 / 登录），所以只在服务端跑。
 */

export type PlatformId = 'bilibili' | 'hackernews' | 'weibo' | 'zhihu';

export interface SourceHeat {
  /** 展示用单位，如「播放」「赞同」 */
  label: string;
  value: number;
}

export interface SourceHit {
  title: string;
  url: string;
  snippet: string;
  publishedAt: number | null;
  heat: SourceHeat | null;
}

/** 各平台的登录 cookie，形如 { zhihu: 'z_c0=...' } */
export type CookieMap = Partial<Record<PlatformId, string>>;

export interface PlatformAdapter {
  id: PlatformId;
  label: string;
  /** 需要登录 cookie 才能用 */
  needsAuth: boolean;
  search(args: {
    query: string;
    limit: number;
    cookies: CookieMap;
    signal?: AbortSignal;
  }): Promise<SourceHit[]>;
}

/** 单个平台的服务端状态，给设置页用 */
export interface PlatformStatus {
  id: PlatformId;
  label: string;
  needsAuth: boolean;
  hasCookie: boolean;
}
