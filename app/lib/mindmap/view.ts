/**
 * 导图画布的视图变换。
 *
 * 纯计算：给定当前视图、鼠标位置、缩放系数，算出新视图 ——
 * 关键是**光标底下的那个点不许动**，否则放大时图会从手里滑走。
 */

export interface View {
  /** 缩放系数 */
  k: number;
  /** 平移（画布像素） */
  x: number;
  y: number;
}

export const MIN_K = 0.25;
export const MAX_K = 3;
/** 「适应」允许缩得更小，图再大也得能一眼看全 */
export const FIT_MIN_K = 0.05;

export const IDENTITY: View = { k: 1, x: 0, y: 0 };

/**
 * 以画布内某点为锚缩放。
 * `lx/ly` 是相对画布左上角的坐标。
 */
export function zoomAt(view: View, lx: number, ly: number, factor: number): View {
  const k = clamp(view.k * factor, MIN_K, MAX_K);
  if (k === view.k) return view;
  const ratio = k / view.k;
  return {
    k,
    x: lx - (lx - view.x) * ratio,
    y: ly - (ly - view.y) * ratio,
  };
}

/** 缩放到指定倍数，同样以画布里某点为锚 */
export function zoomTo(view: View, lx: number, ly: number, k: number): View {
  return zoomAt(view, lx, ly, clamp(k, MIN_K, MAX_K) / view.k);
}

/**
 * 让整张图落在画布中间。
 *
 * 这里的下限比手动缩放宽 —— 「适应」的职责就是把全部装进来，
 * 图再大也得看得见轮廓；手动缩放才需要防止缩到看不清。
 */
export function fitView(
  boxW: number,
  boxH: number,
  contentW: number,
  contentH: number,
  pad = 16,
): View {
  if (contentW <= 0 || contentH <= 0 || boxW <= 0 || boxH <= 0) return IDENTITY;
  const k = clamp(
    Math.min((boxW - pad * 2) / contentW, (boxH - pad * 2) / contentH),
    FIT_MIN_K,
    MAX_K,
  );
  return {
    k,
    x: (boxW - contentW * k) / 2,
    y: (boxH - contentH * k) / 2,
  };
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
