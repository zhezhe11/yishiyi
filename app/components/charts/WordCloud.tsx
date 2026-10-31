'use client';

/**
 * 词云（书籍主题用）。
 *
 * 没引第三方库 —— 阿基米德螺旋逐个试位，撞了就往外交错，
 * 顺序固定（按权重降序），所以每次渲染结果一致。
 */

export interface CloudWord {
  text: string;
  weight: number;
}

interface Placed {
  text: string;
  x: number;
  y: number;
  size: number;
}

const W = 680;
const H = 280;
const MIN_SIZE = 11;
const MAX_SIZE = 34;

export function WordCloud({ words }: { words: CloudWord[] }) {
  if (words.length === 0) {
    return (
      <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '20px 0' }}>
        还没有主题标签 —— 给书加上主题后这里会长出词云。
      </p>
    );
  }

  const placed = place(words);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: 'auto', display: 'block' }}
      role="img"
      aria-label="阅读主题词云"
    >
      {placed.map((p, i) => (
        <text
          key={`${p.text}-${i}`}
          x={p.x}
          y={p.y}
          textAnchor="middle"
          fontSize={p.size}
          fill={i === 0 ? 'var(--blue)' : i < 3 ? 'var(--green)' : 'var(--txt-2)'}
          fontWeight={i < 3 ? 600 : 400}
          opacity={0.9}
        >
          {p.text}
        </text>
      ))}
    </svg>
  );
}

/* ------------------------------------------------------------------ */

function place(words: CloudWord[]): Placed[] {
  const sorted = [...words].sort((a, b) => b.weight - a.weight).slice(0, 28);
  const maxW = Math.max(1, ...sorted.map((w) => w.weight));
  const minW = Math.min(...sorted.map((w) => w.weight));

  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  const out: Placed[] = [];

  for (const word of sorted) {
    const t = maxW === minW ? 1 : (word.weight - minW) / (maxW - minW);
    const size = MIN_SIZE + t * (MAX_SIZE - MIN_SIZE);

    const textW = measure(word.text, size);
    const textH = size * 1.15;

    // 阿基米德螺旋：越往外圈步子越大
    const hit = spiral((x, y) => {
      if (
        x - textW / 2 < 4 ||
        x + textW / 2 > W - 4 ||
        y - textH / 2 < 4 ||
        y + textH / 2 > H - 4
      ) {
        return false;
      }
      const box = { x: x - textW / 2, y: y - textH / 2, w: textW, h: textH };
      const collide = boxes.some(
        (b) =>
          box.x < b.x + b.w &&
          box.x + box.w > b.x &&
          box.y < b.y + b.h &&
          box.y + box.h > b.y,
      );
      if (collide) return false;
      boxes.push(box);
      out.push({ text: word.text, x, y: y + size * 0.35, size });
      return true;
    });

    if (!hit) continue;
  }

  return out;
}

/** 找一个不碰撞的位置，找到就返回 true */
function spiral(tryAt: (x: number, y: number) => boolean): boolean {
  const cx = W / 2;
  const cy = H / 2;
  let angle = 0;
  let radius = 0;
  const step = 0.35;

  for (let i = 0; i < 1600; i++) {
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius * 0.62; // 压扁一点，符合画布比例
    if (tryAt(x, y)) return true;
    angle += step;
    radius += 0.62;
  }
  return false;
}

/** 粗略估宽：中文按一个字宽，英文按 0.55 字宽 */
function measure(text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 255 ? size : size * 0.55;
  }
  return w;
}