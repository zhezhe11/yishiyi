/**
 * 日报「今天」视图的取数规则。
 *
 * 为什么按领域轮转而不是直接取前 N 条：一个领域天天高产、另一个两周一条，
 * 直接按时间排序会让后者永远看不见。轮转保证每个有内容的领域都能露面，
 * 剩下的名额再按时间补齐。
 *
 * 纯函数，好测。
 */

export interface DailyItem {
  id: string;
  feed_id: string;
  first_seen_at: string;
}

export function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/**
 * 取「今天新增」的条目，按领域轮转，最多 limit 条。
 * 今天没有新内容时退回最近的条目（同样轮转），并标记 fallback。
 */
export function pickDaily<T extends DailyItem>(
  items: T[],
  interestOf: (feedId: string) => string,
  limit: number,
  now: Date,
): { items: T[]; fallback: boolean } {
  const todayStart = startOfDay(now);
  const fresh = items.filter((i) => new Date(i.first_seen_at).getTime() >= todayStart);
  const pool = fresh.length > 0 ? fresh : items;

  const byInterest = new Map<string, T[]>();
  for (const item of pool) {
    const key = interestOf(item.feed_id) || 'unknown';
    const list = byInterest.get(key) ?? [];
    list.push(item);
    byInterest.set(key, list);
  }

  // 每个领域内部按时间倒序，领域之间轮转
  for (const list of byInterest.values()) {
    list.sort((a, b) => new Date(b.first_seen_at).getTime() - new Date(a.first_seen_at).getTime());
  }

  const keys = [...byInterest.keys()];
  const out: T[] = [];
  let round = 0;

  while (out.length < limit) {
    let took = false;
    for (const key of keys) {
      const list = byInterest.get(key)!;
      if (round < list.length && out.length < limit) {
        out.push(list[round]);
        took = true;
      }
    }
    if (!took) break;
    round += 1;
  }

  return { items: out, fallback: fresh.length === 0 };
}

/**
 * 该不该自动刷新。
 * @param hour 用户设定的更新时间；null 表示「打开就更新」
 * @param lastFetchedAt 上次成功抓取的时间（毫秒）
 */
export function shouldAutoRefresh(
  hour: number | null,
  lastFetchedAt: number | null,
  now: Date,
): boolean {
  const todayStart = startOfDay(now);

  if (hour === null) {
    // 打开就更新：今天还没抓过就抓
    return lastFetchedAt === null || lastFetchedAt < todayStart;
  }

  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour).getTime();
  if (now.getTime() < scheduled) return false;
  return lastFetchedAt === null || lastFetchedAt < scheduled;
}
