/**
 * 路由处理器的公共小工具。
 */

const MAX_BODY = 16 * 1024;

export class BadRequest extends Error {}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new BadRequest('请求体过大');
  if (!text.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequest('请求体必须是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    throw new BadRequest('请求体不是合法 JSON');
  }
}

export function json(body: unknown, init?: { status?: number; headers?: HeadersInit }): Response {
  const headers = new Headers(init?.headers);
  headers.set('cache-control', 'no-store');
  return Response.json(body, { status: init?.status ?? 200, headers });
}

export function errorJson(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return json({ ok: false, error: message, ...extra }, { status });
}

/** Postgres 唯一约束冲突 */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === '23505';
}

export function isDbError(err: unknown): boolean {
  return typeof (err as { code?: string } | null)?.code === 'string';
}

export function failure(err: unknown, fallback = '服务器内部错误'): Response {
  if (err instanceof BadRequest) return errorJson(err.message, 400);
  console.error('[api]', err);
  return errorJson(fallback, 500);
}
