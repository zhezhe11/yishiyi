'use client';

import { Tabs as RACTabs, TabList, Tab as RACTab } from 'react-aria-components';
import { motion, useReducedMotion } from 'motion/react';
import { useId, useRef, type ReactNode } from 'react';

export interface TabItem {
  key: string;
  label: ReactNode;
}

/**
 * 标签栏 —— 基于 React Aria。
 *
 * 只接管标签这一条：内容仍由调用方按当前 key 渲染。这些页面里的标签有的其实是
 * 筛选（比如书籍按状态过滤），并没有一块能独立挂载的面板，所以不放 TabPanel；
 * 同时把 React Aria 预埋的 aria-controls 删掉，免得指向一个不存在的面板。
 *
 * 换来的：左右方向键切换、Home / End 跳首尾、整组 Tab 键只停一次、焦点可见、
 * aria-selected 由真实选中态驱动（以前只是一串 <button>）。
 */
export function Tabs({
  items,
  value,
  onChange,
  className = 'tabs',
}: {
  items: TabItem[];
  value: string;
  onChange: (key: string) => void;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const pillId = useId();
  const reduce = useReducedMotion();

  return (
    <RACTabs
      selectedKey={value}
      onSelectionChange={(k) => {
        const key = String(k);
        onChange(key);
        // React Aria 只更新 focusedKey，不会把 DOM 焦点挪到新标签；
        // 不补这一下，方向键之后焦点框会一直停在第一个按过的标签上。
        // 只在本就在标签栏里时才动焦点，免得抢走别处的输入。
        const list = listRef.current;
        if (!list || !list.contains(document.activeElement)) return;
        list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
      }}
    >
      <TabList ref={listRef} className={className}>
        {items.map((t) => (
          <RACTab
            key={t.key}
            id={t.key}
            className={t.key === value ? 'on' : undefined}
            render={(props) => {
              const next = { ...props } as Record<string, unknown>;
              delete next['aria-controls'];
              return <div {...next} />;
            }}
          >
            {t.key === value ? (
              <motion.span
                layoutId={`tab-pill-${pillId}`}
                className="tab-pill"
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
              />
            ) : null}
            <span className="tab-label">{t.label}</span>
          </RACTab>
        ))}
      </TabList>
    </RACTabs>
  );
}
