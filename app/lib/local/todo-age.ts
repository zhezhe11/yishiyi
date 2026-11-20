/**
 * 待办的时间线：放了多久还没动。
 *
 * 未完成不等于「今天要做」—— 三个月前加的一条如果还挂着，它和今天新加的一条
 * 混在同一个「未完成 12」里，数字就失去意义了。所以按天数分两档：
 * 活跃的进主列表，太久没动的收进「更早」。
 *
 * 纯函数，好测。
 */

const DAY = 86_400_000;

/** 加了几天（按整天算，负数当 0） */
export function idleDays(createdAt: string, now: number): number {
  const days = Math.floor((now - new Date(createdAt).getTime()) / DAY);
  return days > 0 ? days : 0;
}

export function splitByAge<T extends { created_at: string }>(
  todos: T[],
  now: number,
  staleDays: number,
): { active: T[]; stale: T[] } {
  const cutoff = now - staleDays * DAY;
  const active: T[] = [];
  const stale: T[] = [];
  for (const t of todos) {
    if (new Date(t.created_at).getTime() < cutoff) stale.push(t);
    else active.push(t);
  }
  return { active, stale };
}
