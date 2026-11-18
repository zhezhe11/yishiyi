/**
 * 三维力导向布局 —— 自己写，不引 three.js / d3-force-3d。
 *
 * 节点几百个的量级，两两斥力 O(n²) 一帧也就一两毫秒，没必要上八叉树。
 * 三种力：
 *   - 斥力：所有节点互相推开（库仑式，距离平方反比）
 *   - 弹簧：有边的两端拉向一个理想长度
 *   - 向心：轻轻拉回原点，防止散开的分量飘走
 *
 * 初始位置由 id 哈希决定，同一份数据每次打开长得一样 —— 用户会记住「泉州在左上」。
 */

export interface SimNode {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 越大越难推动 —— 板块节点重一些，稳住骨架 */
  mass: number;
  /** 斥力系数 —— 板块之间推得更开，各自带着自己的一团散开，不挤在中间 */
  charge: number;
}

export interface SimLink {
  a: number;
  b: number;
  length: number;
  strength: number;
}

export interface Sim {
  nodes: SimNode[];
  links: SimLink[];
  alpha: number;
}

const REPULSION = 900;
const CENTER = 0.012;
const DAMPING = 0.62;
const ALPHA_DECAY = 0.985;
const ALPHA_MIN = 0.002;

/** 字符串 → [0,1) 的确定性伪随机 */
export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

export function createSim(
  nodes: Array<{ id: string; mass?: number; charge?: number }>,
  links: Array<{ source: string; target: string; length?: number; strength?: number }>,
  radius = 120,
): Sim {
  const index = new Map(nodes.map((n, i) => [n.id, i]));

  const simNodes: SimNode[] = nodes.map((n) => {
    // 球内均匀分布：方向取单位球面，半径取立方根
    const u = hash01(n.id, 1) * 2 - 1;
    const t = hash01(n.id, 2) * Math.PI * 2;
    const r = radius * Math.cbrt(hash01(n.id, 3) * 0.9 + 0.1);
    const s = Math.sqrt(1 - u * u);
    return {
      id: n.id,
      x: r * s * Math.cos(t),
      y: r * s * Math.sin(t),
      z: r * u,
      vx: 0,
      vy: 0,
      vz: 0,
      mass: n.mass ?? 1,
      charge: n.charge ?? 1,
    };
  });

  const simLinks: SimLink[] = [];
  for (const l of links) {
    const a = index.get(l.source);
    const b = index.get(l.target);
    if (a === undefined || b === undefined || a === b) continue;
    simLinks.push({ a, b, length: l.length ?? 50, strength: l.strength ?? 0.06 });
  }

  return { nodes: simNodes, links: simLinks, alpha: 1 };
}

/** 走一步。返回 false 表示已经稳定，可以不再算了 */
export function step(sim: Sim): boolean {
  if (sim.alpha < ALPHA_MIN) return false;
  const { nodes, links } = sim;
  const n = nodes.length;
  const a = sim.alpha;

  // 斥力
  for (let i = 0; i < n; i++) {
    const p = nodes[i];
    for (let j = i + 1; j < n; j++) {
      const q = nodes[j];
      let dx = p.x - q.x;
      let dy = p.y - q.y;
      let dz = p.z - q.z;
      let d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1) {
        // 重合时给一个确定方向，避免除零
        dx = hash01(p.id + q.id) - 0.5;
        dy = hash01(q.id + p.id) - 0.5;
        dz = 0.1;
        d2 = 1;
      }
      const d = Math.sqrt(d2);
      const f = (REPULSION * a * p.charge * q.charge) / d2;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      const fz = (dz / d) * f;
      p.vx += fx / p.mass;
      p.vy += fy / p.mass;
      p.vz += fz / p.mass;
      q.vx -= fx / q.mass;
      q.vy -= fy / q.mass;
      q.vz -= fz / q.mass;
    }
  }

  // 弹簧
  for (const l of links) {
    const p = nodes[l.a];
    const q = nodes[l.b];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const dz = q.z - p.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const f = (d - l.length) * l.strength * a;
    const fx = (dx / d) * f;
    const fy = (dy / d) * f;
    const fz = (dz / d) * f;
    p.vx += fx / p.mass;
    p.vy += fy / p.mass;
    p.vz += fz / p.mass;
    q.vx -= fx / q.mass;
    q.vy -= fy / q.mass;
    q.vz -= fz / q.mass;
  }

  // 向心 + 积分
  for (const p of nodes) {
    p.vx -= p.x * CENTER * a;
    p.vy -= p.y * CENTER * a;
    p.vz -= p.z * CENTER * a;
    p.vx *= DAMPING;
    p.vy *= DAMPING;
    p.vz *= DAMPING;
    p.x += p.vx;
    p.y += p.vy;
    p.z += p.vz;
  }

  sim.alpha *= ALPHA_DECAY;
  return true;
}

/** 一口气跑到差不多稳定 —— 首帧就给一个像样的形状，而不是从一团乱麻开始炸开 */
export function warmUp(sim: Sim, ticks = 160): void {
  for (let i = 0; i < ticks && step(sim); i++) {
    /* 只跑不画 */
  }
}

/** 拖动某个节点或数据变了之后，让布局再动一会儿 */
export function reheat(sim: Sim, alpha = 0.3): void {
  sim.alpha = Math.max(sim.alpha, alpha);
}

/* ── 相机 ─────────────────────────────────────────────────────────── */

export interface Camera {
  /** 绕竖轴转 */
  yaw: number;
  /** 绕横轴转（上下看） */
  pitch: number;
  /** 视距，越大越远 */
  distance: number;
}

export interface Projected {
  x: number;
  y: number;
  /** 透视缩放，越近越大 */
  scale: number;
  /** 旋转后的深度，越大越远 —— 用来排序和淡出 */
  depth: number;
}

/**
 * 把三维点投到屏幕上。
 * 先绕 y 轴转 yaw，再绕 x 轴转 pitch，最后透视除法。
 */
export function project(
  p: { x: number; y: number; z: number },
  cam: Camera,
  cx: number,
  cy: number,
  focal: number,
): Projected {
  const cosY = Math.cos(cam.yaw);
  const sinY = Math.sin(cam.yaw);
  const x1 = p.x * cosY - p.z * sinY;
  const z1 = p.x * sinY + p.z * cosY;

  const cosP = Math.cos(cam.pitch);
  const sinP = Math.sin(cam.pitch);
  const y2 = p.y * cosP - z1 * sinP;
  const z2 = p.y * sinP + z1 * cosP;

  const depth = z2 + cam.distance;
  const scale = focal / Math.max(1, depth);
  return { x: cx + x1 * scale, y: cy + y2 * scale, scale, depth };
}

/** 整张图的半径 —— 「适应」时用来算视距 */
export function extent(sim: Sim): number {
  let r = 0;
  for (const p of sim.nodes) r = Math.max(r, Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z));
  return r || 100;
}
