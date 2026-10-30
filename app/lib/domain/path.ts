/**
 * payload 路径解析。
 *
 * 被敏感度评估器（判定准标识符命中）与指标写入（解析可量化字段）共用，
 * 所以放在 domain 层而不是任一方的私有目录。
 */

/**
 * 按路径取值，路径支持 'a.b' 与 'a[].c'。
 * 返回数组（数组字段会展开成多个值）。
 */
export function collectValues(payload: unknown, path: string): unknown[] {
  let current: unknown[] = [payload];
  for (const part of path.split('.')) {
    const isArray = part.endsWith('[]');
    const key = isArray ? part.slice(0, -2) : part;
    const next: unknown[] = [];
    for (const c of current) {
      if (c === null || typeof c !== 'object') continue;
      const v = (c as Record<string, unknown>)[key];
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) next.push(...v);
      else next.push(v);
    }
    current = next;
  }
  return current;
}

/** 取第一个匹配值 */
export function getPath(payload: unknown, path: string): unknown {
  const values = collectValues(payload, path);
  return values[0];
}

/** 路径是否存在且有值 */
export function hasPath(payload: unknown, path: string): boolean {
  return collectValues(payload, path).length > 0;
}
