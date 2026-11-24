/**
 * 鉴权的浏览器端调用。
 *
 * 三种结果要分得清：
 *   json   —— 服务端在线
 *   html   —— 静态导出包 / 没配服务端（拿到的是一张 HTML 页面）
 *   网络错误 —— 服务器挂了或断网
 * 只有 json 才代表「有账号系统」。
 */

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  track: string | null;
  createdAt: string;
}

export type ApiCall =
  | { kind: 'json'; status: number; data: Record<string, unknown> }
  | { kind: 'html'; status: number }
  | { kind: 'network'; error: string };

export async function callAuth(path: string, body?: unknown): Promise<ApiCall> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: body === undefined ? '{}' : JSON.stringify(body),
    });

    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) return { kind: 'html', status: res.status };

    const data = (await res.json()) as Record<string, unknown>;
    return { kind: 'json', status: res.status, data };
  } catch (err) {
    return { kind: 'network', error: err instanceof Error ? err.message : String(err) };
  }
}

export function userFrom(data: Record<string, unknown>): AuthUser | null {
  const raw = data.user;
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (typeof u.id !== 'string' || typeof u.email !== 'string') return null;
  return {
    id: u.id,
    email: u.email,
    displayName: typeof u.displayName === 'string' ? u.displayName : null,
    track: typeof u.track === 'string' ? u.track : null,
    createdAt: typeof u.createdAt === 'string' ? u.createdAt : '',
  };
}
