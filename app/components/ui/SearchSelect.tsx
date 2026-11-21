'use client';

import {
  Button,
  ComboBox,
  Input,
  ListBox,
  ListBoxItem,
  Popover,
} from 'react-aria-components';
import { useState, type CSSProperties } from 'react';

/**
 * 可搜索的单选 —— 基于 React Aria ComboBox。
 *
 * 选项多到需要翻的时候用（比如把记录关联到已有的人/城市/书）。
 * 点开后直接输入就能筛，选中即触发 onPick，随后清空输入、保持未选中状态 ——
 * 它是个「挑一个就执行」的动作，不是要长期显示当前值的下拉。
 */
export function SearchSelect({
  options,
  placeholder,
  ariaLabel,
  onPick,
  inputClassName = 'input',
  style,
}: {
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  ariaLabel: string;
  onPick: (value: string) => void;
  inputClassName?: string;
  style?: CSSProperties;
}) {
  const [input, setInput] = useState('');
  // React Aria 的默认过滤只在 items 非受控时生效；这里自己筛，规则看得见也更好调。
  const q = input.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;

  return (
    <ComboBox
      aria-label={ariaLabel}
      items={shown}
      inputValue={input}
      onInputChange={setInput}
      selectedKey={null}
      onSelectionChange={(k) => {
        if (k == null) return;
        onPick(String(k));
        setInput('');
      }}
      allowsCustomValue={false}
      menuTrigger="focus"
    >
      <div className="search-select" style={style}>
        <Input className={inputClassName} placeholder={placeholder} />
        <Button className="search-select-arrow" aria-label="展开选项">
          ▾
        </Button>
      </div>

      <Popover className="select-content" offset={4}>
        <ListBox className="select-viewport">
          {(item: { value: string; label: string }) => (
            <ListBoxItem id={item.value} textValue={item.label} className="select-item">
              {item.label}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}
