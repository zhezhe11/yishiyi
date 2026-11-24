/**
 * 模型调用入口。
 *
 * 浏览器只发「问什么」，Key 在服务端解密后发往上游 —— 抓包与前端代码里
 * 都不会出现 API Key。上下文接口只回模型名与信任等级。
 */

import { currentUser } from '@/lib/server/auth';
import { serverDb } from '@/lib/server/db';
import { LlmSetupError, providerFor, publicContext } from '@/lib/server/llm';
import { errorJson, json } from '@/lib/server/request';
import type { CompletionRequest, StructuredRequest } from '@/lib/providers/types';

const MAX_BODY = 2 * 1024 * 1024;

export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return errorJson('请求体过大', 413);

    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text || '{}') as Record<string, unknown>;
    } catch {
      return errorJson('请求体不是合法 JSON', 400);
    }

    const op = typeof body.op === 'string' ? body.op : '';
    const providerId = typeof body.providerId === 'string' ? body.providerId : undefined;

    const db = await serverDb();
    const user = await currentUser(db, req);
    if (!user) return errorJson('请先登录', 401);

    if (op === 'context') {
      return json({ result: await publicContext(db, user.id, providerId) });
    }

    const { provider } = await providerFor(db, user.id, providerId);
    const payload = (body.req ?? {}) as Record<string, unknown>;

    switch (op) {
      case 'complete': {
        if (typeof payload.model !== 'string' || !Array.isArray(payload.messages)) {
          return errorJson('缺少模型名或消息', 400);
        }
        const result = await provider.complete({
          ...(payload as unknown as CompletionRequest),
          signal: req.signal,
        });
        return json({ result });
      }
      case 'parse': {
        if (typeof payload.model !== 'string' || typeof payload.instructions !== 'string') {
          return errorJson('缺少模型名或指令', 400);
        }
        const result = await provider.parseStructured({
          ...(payload as unknown as StructuredRequest),
          signal: req.signal,
        });
        return json({ result });
      }
      case 'models': {
        if (!provider.listModels) return errorJson('这个接入点不支持列出模型', 400);
        return json({ result: await provider.listModels() });
      }
      case 'probe':
        return json({ result: await provider.probe() });
      default:
        return errorJson('未知操作', 400);
    }
  } catch (err) {
    if (err instanceof LlmSetupError) return errorJson(err.message, 400);
    const message = err instanceof Error ? err.message : String(err);
    console.error('[llm]', message);
    return errorJson(message.slice(0, 300) || '模型调用失败', 502);
  }
}
