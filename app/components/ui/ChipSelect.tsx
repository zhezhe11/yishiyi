'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useId, type CSSProperties, type ReactNode } from 'react';

export interface ChipOption {
  value: string;
  label: ReactNode;
}

/**
 * 单选芯片组 —— 筛选行、模块选择这类「一排胶囊选一个」。
 *
 * 和 Segmented 一样，选中态是一块共享的滑块（motion 的 layoutId），
 * 切换时在芯片之间滑过去；多选场景不要用这个组件。
 */
export function ChipSelect({
  options,
  value,
  onChange,
  className = 'chips',
  chipClassName = 'chip',
  style,
  chipStyle,
  ariaLabel,
}: {
  options: ChipOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  chipClassName?: string;
  style?: CSSProperties;
  /** 逐个芯片的额外样式（比如首页那排小一号的） */
  chipStyle?: CSSProperties;
  ariaLabel?: string;
}) {
  const pillId = useId();
  const reduce = useReducedMotion();

  return (
    <span className={className} style={style} role="group" aria-label={ariaLabel}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            className={`${chipClassName}${on ? ' on' : ''}`}
            style={chipStyle}
            aria-pressed={on}
            onClick={() => onChange(o.value)}
          >
            {on ? (
              <motion.span
                layoutId={`chip-pill-${pillId}`}
                className="chip-pill"
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 36 }}
              />
            ) : null}
            <span className="chip-label">{o.label}</span>
          </button>
        );
      })}
    </span>
  );
}
