/**
 * 时间轴的计算。
 *
 * 把「刻度怎么切、跨度怎么写人话」从组件里抽出来 —— 这些是纯计算，
 * 能单独测；组件只负责画。
 */

export interface AxisTick {
  x: number;
  label: string;
}

const DAY = 86_400_000;

/** 刻度：跨度越长切得越粗 */
export function buildTicks(
  from: number,
  to: number,
  xOf: (t: number) => number,
): AxisTick[] {
  const out: AxisTick[] = [];
  const days = (to - from) / DAY;

  if (days > 730) {
    // 按年
    for (let y = new Date(from).getFullYear(); y <= new Date(to).getFullYear(); y++) {
      const t = new Date(y, 0, 1).getTime();
      if (t < from - DAY * 200) continue;
      if (t > to) break;
      out.push({ x: xOf(t), label: `${y}` });
    }
    return out;
  }

  if (days > 120) {
    // 按季度
    let y = new Date(from).getFullYear();
    let m = Math.floor(new Date(from).getMonth() / 3) * 3;
    for (;;) {
      const t = new Date(y, m, 1).getTime();
      if (t > to) break;
      if (t >= from - DAY * 100) {
        out.push({ x: xOf(t), label: `${y}.${String(m + 1).padStart(2, '0')}` });
      }
      m += 3;
      if (m >= 12) {
        m = 0;
        y += 1;
      }
    }
    return out;
  }

  // 按月
  const cur = new Date(from);
  cur.setDate(1);
  while (cur.getTime() <= to) {
    const t = cur.getTime();
    if (t >= from - DAY * 40) {
      out.push({
        x: xOf(t),
        label: `${cur.getFullYear()}.${String(cur.getMonth() + 1).padStart(2, '0')}`,
      });
    }
    cur.setMonth(cur.getMonth() + 1);
  }
  return out;
}

/** 跨度写成人话 */
export function spanText(ms: number): string {
  const days = Math.round(ms / DAY);
  if (days < 60) return `${days} 天`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `${months} 个月`;
  let years = Math.floor(days / 365.25);
  let rem = Math.round((days - years * 365.25) / 30.44);
  // 四舍五入可能凑出「1 年 12 个月」这种话
  if (rem >= 12) {
    years += 1;
    rem = 0;
  }
  return rem > 0 ? `${years} 年 ${rem} 个月` : `${years} 年`;
}
