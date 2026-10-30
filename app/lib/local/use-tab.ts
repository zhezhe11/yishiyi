'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * 合并页的标签选择。
 *
 * 支持 `?tab=xxx` 直达（比如从总览的「我的技能」卡片进来），
 * 切换时同步写回 URL，刷新和分享都能保住位置。
 */
export function useTabParam(defaultKey: string): [string, (key: string) => void] {
  const [tab, setTab] = useState(defaultKey);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('tab');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
    if (q) setTab(q);
  }, []);

  const select = useCallback((key: string) => {
    setTab(key);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', key);
    window.history.replaceState(null, '', url.toString());
  }, []);

  return [tab, select];
}