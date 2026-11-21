'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useId, type CSSProperties, type ReactNode } from 'react';

export interface SegOption {
  value: string;
  label: ReactNode;
  /** 鼠标悬停时的说明 */
  title?: string;
}

/**
 * 分段切换 —— 两三个互斥选项挤在一条里。
 *
 * 选中态不是每个按钮各自变色，而是一块共享的滑块（motion 的 layoutId）
 * 在选项之间滑过去；系统开了「减少动态效果」时直接跳，不做过渡。
 */
export function Segmented({
  options,
  value,
  onChange,
  className = 'seg',
  style,
  ariaLabel,
}: {
  options: SegOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}) {
  const pillId = useId();
  const reduce = useReducedMotion();

  return (
    <div className={className} style={style} role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'on' : ''}
          aria-pressed={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.value === value ? (
            <motion.span
              layoutId={`seg-pill-${pillId}`}
              className="seg-pill"
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 36 }}
            />
          ) : null}
          <span className="seg-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
