'use client';

import * as SelectPrimitive from '@radix-ui/react-select';
import type { CSSProperties } from 'react';

/**
 * 下拉选择 —— 基于 Radix Select。
 *
 * 原生 select 的选项列表由系统绘制，深色主题下会变成白底白字，也接管不了样式。
 * Radix 给的是可完全自定义的浮层，键盘、屏幕阅读器、长列表滚动都是它处理。
 *
 * 注意：Radix 不允许把空字符串当选项值（留给 placeholder），
 * 需要「不选」语义时请传一个哨兵值，例如 '__none__'，在外面自己映射。
 */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function Select({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  disabled,
  style,
  className = 'input',
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  style?: CSSProperties;
  /** 默认套用 .input 的外观 */
  className?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        className={`${className} select-trigger`}
        aria-label={ariaLabel}
        style={style}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon className="select-arrow" aria-hidden>
          ▾
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content className="select-content" position="popper" sideOffset={4}>
          <SelectPrimitive.Viewport className="select-viewport">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="select-item"
              >
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="select-check">✓</SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
