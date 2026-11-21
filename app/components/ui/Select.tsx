'use client';

import {
  Button,
  ListBox,
  ListBoxItem,
  Popover,
  Select as RACSelect,
  SelectValue,
} from 'react-aria-components';
import type { CSSProperties } from 'react';

/**
 * 下拉选择 —— 基于 React Aria。
 *
 * 和上一版（Radix）保持同一套调用方式：value / onChange / options。
 * 换来的：键盘上下键移动高亮、Enter 选中、Esc 关闭、输入首字母跳转、
 * 焦点关闭后还给触发按钮，读屏能念出「列表、已选 X」。
 *
 * 注意：React Aria 的选项 key 不能是空串，需要「不选」语义时仍用哨兵值
 * （例如 '__none__'），在外面自己映射 —— 和以前一样。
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
    <RACSelect
      selectedKey={value === '' ? null : value}
      onSelectionChange={(k) => onChange(k == null ? '' : String(k))}
      isDisabled={disabled}
      aria-label={ariaLabel}
      placeholder={placeholder}
    >
      <Button className={`${className} select-trigger`} style={style}>
        <SelectValue className="select-value" />
        <span className="select-arrow" aria-hidden>
          ▾
        </span>
      </Button>

      <Popover className="select-content" offset={4}>
        <ListBox className="select-viewport">
          {options.map((o) => (
            <ListBoxItem key={o.value} id={o.value} isDisabled={o.disabled} className="select-item">
              {({ isSelected }) => (
                <>
                  <span>{o.label}</span>
                  {isSelected ? (
                    <span className="select-check" aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </RACSelect>
  );
}
