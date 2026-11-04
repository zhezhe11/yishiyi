/**
 * 时间数轴的计算（§56）。
 *
 * 把「数轴怎么切刻度、空档在哪、跨度怎么写」从组件里抽出来 ——
 * 这些是纯计算，能单独测；组件只负责画。
 */

export interface AxisPoint {
  id: string;
  title: string;
  at: Date;
  /** 成长轨道：student / career */
  track: string;
}

export interface AxisTick {
  x: number;
  label: string;
}

export interface AxisModel {
  /** 按时间升序 */
  points: AxisPoint[];
  from: number;
  to: number;
  span: number;
  xOf: (t: number) => number;
  ticks: AxisTick[];
  /** 相邻事件之间最长的一段空白 */
  longest: { from: number; to: number; days: number };
  first: AxisPoint;
  last: AxisPoint;
}

export interface AxisOptions {
  width: number;
  pad: number;
}

const DAY = 86_400_000;

export function buildAxis(
  points: AxisPoint[],
  opts: AxisOptions,
): AxisModel | null {
  if (points.length === 0) return null;

  const sorted = [...points].sort((a, b) => a.at.getTime() - b.at.getTime());
  const from = sorted[0].at.getTime();
  const to = sorted[sorted.length - 1].at.getTime();

  // 单点或全在同一天 —— 画不出轴，给个最小跨度
  const span = Math.max(to - from, DAY);
  const fromX = opts.pad;
  const toX = opts.width - opts.pad;

  const xOf = (t: number) => fromX + ((t - from) / span) * (toX - fromX);

  const ticks = buildTicks(from, to, xOf);

  let longest = { from: 0, to: 0, days: 0 };
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1].at.getTime();
    const b = sorted[i].at.getTime();
    const gap = Math.round((b - a) / DAY);
    if (gap > longest.days) longest = { from: a, to: b, days: gap };
  }

  return { points: sorted, from, to, span, xOf, ticks, longest, first: sorted[0], last: sorted[sorted.length - 1] };
}

/** 刻度：跨度越长切得越粗 */
function buildTicks(from: number, to: number, xOf: (t: number) => number): AxisTick[] {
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
  const years = Math.floor(days / 365.25);
  const rem = Math.round((days - years * 365.25) / 30.44);
  return rem > 0 ? `${years} 年 ${rem} 个月` : `${years} 年`;
}
