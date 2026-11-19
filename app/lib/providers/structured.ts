/**
 * 五级降级链的执行器（§5.5）。
 *
 *   tool → json_schema → prompt → repair → review
 *
 * 各协议负责提供前三级的具体做法；这个执行器负责：
 *   · 逐级尝试，能力类失败就下一级
 *   · 拿到文本后先严格解析 + schema 校验
 *   · 全部失败后用宽松修补器再救一次
 *   · 仍失败则落到 review，**返回原始文本，永不静默丢弃**
 */

import { ProviderError, llmErrorFromThrown, isFatal } from './errors';
import { repairJson, extractJson } from '@/lib/json/repair';
import { validate } from '@/lib/json/validate';
import type {
  DegradeLevel,
  JSONSchema,
  LLMError,
  StructuredResult,
  Usage,
} from './types';

export interface AttemptOutput {
  /** 原始响应文本（tool 级可用 JSON.stringify 回填） */
  raw: string;
  /** 已经解析好的值；未提供则从 raw 解析 */
  value?: unknown;
  usage?: Usage;
}

export interface StructuredAttempt {
  level: DegradeLevel;
  run: () => Promise<AttemptOutput>;
}

function parseFailed(message: string): LLMError {
  return { code: 'parse_failed', message, retryable: false };
}

/**
 * 跑降级链。
 *
 * 说明：鉴权类错误直接抛 —— 换级别也救不回来。
 */
export async function runDegradation<T>(
  attempts: StructuredAttempt[],
  schema: JSONSchema,
): Promise<StructuredResult<T>> {
  const started = Date.now();
  let lastRaw = '';
  let lastUsage: Usage | undefined;
  let lastError: LLMError | undefined;

  for (const attempt of attempts) {
    try {
      const out = await attempt.run();
      if (out.raw) lastRaw = out.raw;
      if (out.usage) lastUsage = out.usage;

      const candidate =
        out.value !== undefined ? out.value : extractJson(out.raw);
      if (candidate === undefined) {
        lastError = parseFailed('响应里找不到 JSON');
        continue;
      }

      const checked = validate<T>(candidate, schema);
      if (checked.ok) {
        return {
          value: checked.value,
          level: attempt.level,
          raw: out.raw,
          usage: out.usage ?? lastUsage,
          latencyMs: Date.now() - started,
        };
      }

      lastError = parseFailed(`不符合 schema：${checked.errors.slice(0, 3).join('; ')}`);
    } catch (err) {
      const llmErr =
        err instanceof ProviderError ? err.error : llmErrorFromThrown(err);
      if (isFatal(llmErr)) throw err;
      lastError = llmErr;
      // 能力类 / 瞬时类都继续试下一级
    }
  }

  // 第 4 级：宽松修补
  if (lastRaw) {
    const repaired = repairJson(lastRaw);
    if (repaired !== undefined) {
      const checked = validate<T>(repaired, schema);
      if (checked.ok) {
        return {
          value: checked.value,
          level: 'repair',
          raw: lastRaw,
          usage: lastUsage,
          latencyMs: Date.now() - started,
        };
      }
      lastError = parseFailed(
        `修补后仍不符合 schema：${checked.errors.slice(0, 3).join('; ')}`,
      );
    }
  }

  // 第 5 级：返回解析错误，由界面直接提示
  return {
    value: null,
    level: 'review',
    raw: lastRaw,
    usage: lastUsage,
    latencyMs: Date.now() - started,
    error: lastError ?? parseFailed('未能获得可用的结构化结果'),
  };
}