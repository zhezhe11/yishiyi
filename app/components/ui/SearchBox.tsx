'use client';

import { Button, Input, SearchField } from 'react-aria-components';
import type { CSSProperties, Ref } from 'react';

/**
 * 搜索框 —— 基于 React Aria。
 *
 * 带清空按钮和 Esc 清空；输入过程中的组字（拼音）不会被当成搜索词提交。
 * 外观沿用 .input，清空按钮自己定位，所以外面不用再包 .input-wrap。
 */
export function SearchBox({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = 'input',
  style,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  style?: CSSProperties;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <SearchField
      className="search-box"
      style={style}
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
    >
      <Input ref={inputRef} className={className} placeholder={placeholder} />
      <Button className="search-clear" aria-label="清空搜索">
        ×
      </Button>
    </SearchField>
  );
}
