/**
 * 跨域相关性（§3 L2 层）。
 *
 * 这是整个产品的核心价值：单看一个域看不出东西，
 * 把「训练量」和「睡眠」放在一起才知道练得狠的那周睡得差。
 *
 * 全部在本地算 —— 数字必须可复现、可验证，LLM 只负责解读。
 */

export interface SeriesPoint {
  /** 时间戳（毫秒） */
  t: number;
  v: number;
}

export interface PairResult {
  aLabel: string;
  bLabel: string;
  /** 同时刻的相关系数 */
  pearson: number;
  /** 相关系数绝对值最大时的滞后（天）：正 = a 领先 b */
  lagDays: number;
  /** 该滞后下的相关系数 */
  bestPearson: number;
  /** 参与计算的重叠点数 */
  n: number;
  direction: 'positive' | 'negative' | 'none';
  /** 强 / 中 / 弱 */
  strength: 'strong' | 'moderate' | 'weak' | 'none';
}

const DAY = 86_400_000;

/** 样本少于这个天数，结论不可靠 */
export const MIN_SAMPLES = 7;

/** 按天分桶，求均值 —— 缺失的日子跳过 */
export function bucketByDay(points: SeriesPoint[]): Map<number, number> {
  const sums = new Map<number, { sum: number; n: number }>();
  for (const p of points) {
    if (!Number.isFinite(p.v)) continue;
    const day = Math.floor(p.t / DAY) * DAY;
    const cur = sums.get(day) ?? { sum: 0, n: 0 };
    cur.sum += p.v;
    cur.n += 1;
    sums.set(day, cur);
  }
  const out = new Map<number, number>();
  for (const [day, { sum, n }] of sums) out.set(day, sum / n);
  return out;
}

/** 皮尔逊相关系数；样本不足或方差为零时返回 null */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;

  const mx = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const my = ys.slice(0, n).reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;

  const r = num / Math.sqrt(dx * dy);
  return Number.isFinite(r) ? Math.max(-1, Math.min(1, r)) : null;
}

/**
 * 两个日序列的相关性，带滞后搜索。
 *
 * lagDays > 0 表示 a 领先 b（a[t] 对 b[t+lag]）。
 * 真实世界里「先多练 → 后睡不好」这类因果有时间差，不搜滞后会漏掉。
 */
export function correlate(
  a: SeriesPoint[],
  b: SeriesPoint[],
  opts: { maxLagDays?: number } = {},
): PairResult | null {
  const ma = bucketByDay(a);
  const mb = bucketByDay(b);

  const days = [...new Set([...ma.keys(), ...mb.keys()])].sort((x, y) => x - y);
  if (days.length < 4) return null;

  // 滞后的搜索范围不能超过重叠天数的三分之一。
  // 否则 4 个样本也能算出「滞后 10 天」这种明显过拟合的结论。
  const overlap = days.filter((d) => ma.has(d) && mb.has(d)).length;
  const maxLag = Math.max(0, Math.min(opts.maxLagDays ?? 14, Math.floor(overlap / 3)));

  let best: { r: number; lag: number; n: number } | null = null;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const day of days) {
      const va = ma.get(day);
      const vb = mb.get(day + lag * DAY);
      if (va === undefined || vb === undefined) continue;
      xs.push(va);
      ys.push(vb);
    }
    // 重叠样本太少的滞后不看 —— 5 个点算出来的相关系数纯属噪声
    if (xs.length < MIN_SAMPLES) continue;
    const r = pearson(xs, ys);
    if (r === null) continue;

    const abs = Math.abs(r);
    const bestAbs = best ? Math.abs(best.r) : -1;

    if (!best || abs > bestAbs + 0.02) {
      best = { r, lag, n: xs.length };
    } else if (abs >= bestAbs - 0.02 && Math.abs(lag) < Math.abs(best.lag)) {
      // 相关强度差不多时，取更简单的那个解释（更小的滞后）
      best = { r, lag, n: xs.length };
    }
  }

  if (!best) return null;

  const r = best.r;
  const abs = Math.abs(r);
  return {
    aLabel: '',
    bLabel: '',
    pearson: r,
    lagDays: best.lag,
    bestPearson: r,
    n: best.n,
    direction: abs < 0.15 ? 'none' : r > 0 ? 'positive' : 'negative',
    strength:
      abs >= 0.6 ? 'strong' : abs >= 0.35 ? 'moderate' : abs >= 0.15 ? 'weak' : 'none',
  };
}

/** 一次算多对 */
export function correlateAll(
  items: Array<{ label: string; series: SeriesPoint[] }>,
  opts: { maxLagDays?: number } = {},
): PairResult[] {
  const out: PairResult[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const r = correlate(items[i].series, items[j].series, opts);
      if (!r) continue;
      out.push({ ...r, aLabel: items[i].label, bLabel: items[j].label });
    }
  }
  // 相关性最强的排前面
  return out.sort((x, y) => Math.abs(y.bestPearson) - Math.abs(x.bestPearson));
}

/** 一句话概括相关性，给 LLM 之前的模板兜底 */
export function describeCorrelation(r: PairResult): string {
  if (r.strength === 'none') {
    return `${r.aLabel} 和 ${r.bLabel} 之间看不出明显关系（|r| = ${Math.abs(r.bestPearson).toFixed(2)}）。`;
  }
  const dir = r.direction === 'positive' ? '同向' : '反向';
  const lead =
    r.lagDays === 0
      ? '基本同时'
      : r.lagDays > 0
        ? `${r.aLabel} 领先约 ${r.lagDays} 天`
        : `${r.bLabel} 领先约 ${Math.abs(r.lagDays)} 天`;
  return `${r.aLabel} 和 ${r.bLabel} 呈${dir}关系（r = ${r.bestPearson.toFixed(2)}），${lead}，样本 ${r.n} 天。`;
}
