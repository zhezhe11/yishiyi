/**
 * 数据操作入口。
 *
 * 客户端只发 `模块.函数` 与参数，SQL 在服务器上跑，userId 取自会话 ——
 * 前端无法指定「操作谁的数据」。这是阶段 2 的核心闸门。
 *
 * 图片走 data URL，单张可能几 MB，所以这里的请求体上限比别的接口宽。
 */

import { currentUser } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { UnknownOp, runOp } from '@/lib/server/ops';
import { errorJson, json } from '@/lib/server/request';

const MAX_BODY = 16 * 1024 * 1024;

/** Map / Set 走不了 JSON，用标记包一层，客户端还原 */
function encode(value: unknown): unknown {
  if (value instanceof Map) return { __map: [...value.entries()] };
  if (value instanceof Set) return { __set: [...value] };
  return value;
}

export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return errorJson('请求体过大', 413);

    let body: { op?: unknown; args?: unknown } = {};
    try {
      body = JSON.parse(text || '{}') as typeof body;
    } catch {
      return errorJson('请求体不是合法 JSON', 400);
    }

    const db = await serverDb();
    const user = await currentUser(db, req);
    if (!user) return errorJson('请先登录', 401);

    try {
      const result = await runOp(db, user.id, body.op, body.args);
      return json({ result: encode(result) });
    } catch (err) {
      if (err instanceof UnknownOp) return errorJson(err.message, 400);
      const message = err instanceof Error ? err.message : String(err);
      console.error('[rpc]', body.op, message);
      return errorJson(message.slice(0, 300) || '操作失败', 500);
    }
  } catch (err) {
    console.error('[rpc]', err);
    return errorJson('服务器内部错误', 500);
  }
}
