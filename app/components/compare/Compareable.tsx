'use client';

import type { ReactNode } from 'react';

import { useCompare, type CompareItem } from './CompareContext';

/**
 * 可加入对比台的图表元素。
 *
 * 交互上不做成"Shift+点击"那种隐藏手势 —— 移动端根本没有 Shift。
 * 直接点就加入/移出，并在容器上给出可见的提示。
 */
export function Compareable({
  item,
  children,
  style,
}: {
  item: CompareItem;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  const { toggle, has } = useCompare();
  const on = has(item.id);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        toggle(item);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle(item);
        }
      }}
      title={`${item.detail}　点击${on ? '移出' : '加入'}对比台`}
      style={{
        cursor: 'pointer',
        borderRadius: 'var(--r-md)',
        outline: on ? '1.5px solid var(--blue)' : 'none',
        outlineOffset: 2,
        transition: 'outline .15s var(--ease)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}
