/**
 * JSON Schema 校验。
 *
 * 用 ajv 的 2020-12 实现（与 lib/providers/types.ts 里的 JSONSchema 子集对应）。
 * 编译结果按 schema 对象缓存 —— 我们的 schema 都是模块级常量，命中率极高。
 */

import Ajv2020 from 'ajv/dist/2020';

import type { JSONSchema } from '@/lib/providers/types';

const ajv = new Ajv2020({
  strict: false,
  allErrors: true,
  allowUnionTypes: true,
  validateFormats: false,
});

type Validator = (value: unknown) => boolean;

const cache = new WeakMap<object, Validator>();

function validatorFor(schema: JSONSchema): Validator {
  const key = schema as object;
  const hit = cache.get(key);
  if (hit) return hit;
  const compiled = ajv.compile(schema as object) as Validator;
  cache.set(key, compiled);
  return compiled;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

/** 校验并断言类型。成功时把值原样返回。 */
export function validate<T = unknown>(
  value: unknown,
  schema: JSONSchema,
): ValidationResult<T> {
  const fn = validatorFor(schema);
  if (fn(value)) return { ok: true, value: value as T };

  const errors = ((fn as unknown as {
    errors?: Array<{ instancePath?: string; message?: string; params?: Record<string, unknown> }>;
  }).errors ?? []).map((e) => {
    // 多出来的字段名要带上，否则只看到一句 "must NOT have additional properties"，无从修
    const extra = e.params?.additionalProperty;
    const named = typeof extra === 'string' ? `（${extra}）` : '';
    return `${e.instancePath || '/'} ${e.message ?? '不符合 schema'}${named}`;
  });
  return { ok: false, errors };
}

/** schema 本身是否可编译（开发期自检用） */
export function compiles(schema: JSONSchema): boolean {
  try {
    validatorFor(schema);
    return true;
  } catch {
    return false;
  }
}