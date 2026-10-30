/**
 * 混合逻辑时钟（Hybrid Logical Clock）。
 *
 * 设备时钟会漂，纯时间戳比较会丢数据。HLC =（物理时间, 逻辑计数, 节点 ID），
 * 节点 ID 做 tie-break 保证全序 —— 于是所有设备对同一字段的合并结果一致，
 * 无需中心裁决（§28.3）。
 */

export interface HLC {
  /** 物理时间（毫秒） */
  ms: number;
  /** 逻辑计数 */
  c: number;
  /** 节点 ID（设备标识） */
  node: string;
}

export function hlcCompare(a: HLC, b: HLC): number {
  if (a.ms !== b.ms) return a.ms - b.ms;
  if (a.c !== b.c) return a.c - b.c;
  return a.node < b.node ? -1 : a.node > b.node ? 1 : 0;
}

/**
 * 生成新的 HLC。
 * 本地时钟推进到 max(本地, 远端)；物理时间未变则逻辑计数 +1。
 */
export function hlcNow(local: HLC, remote?: HLC): HLC {
  const wall = Date.now();
  const remoteMs = remote?.ms ?? 0;
  const maxMs = Math.max(local.ms, remoteMs, wall);

  if (maxMs === local.ms && maxMs === remoteMs) {
    return { ms: maxMs, c: Math.max(local.c, remote?.c ?? 0) + 1, node: local.node };
  }
  if (maxMs === local.ms) {
    return { ms: maxMs, c: local.c + 1, node: local.node };
  }
  if (maxMs === remoteMs) {
    return { ms: maxMs, c: (remote?.c ?? 0) + 1, node: local.node };
  }
  return { ms: wall, c: 0, node: local.node };
}

/** 收到远端 HLC 时推进本地时钟 */
export function hlcReceive(local: HLC, remote: HLC): HLC {
  return hlcNow(local, remote);
}

/** 从数据库读回的 jsonb 还原成 HLC */
export function parseHLC(value: unknown): HLC {
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    return {
      ms: Number(v.ms ?? 0),
      c: Number(v.c ?? 0),
      node: String(v.node ?? ''),
    };
  }
  return { ms: 0, c: 0, node: '' };
}
