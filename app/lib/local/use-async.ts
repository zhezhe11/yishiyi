'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 从本地数据库异步取数。
 *
 * 为什么单独抽出来：`setState-in-effect` 这条规则会拦下「挂载后读数据」
 * 这种写法。但这里读的是 IndexedDB，setState 发生在 await 之后，
 * 不是同步渲染级联。把这一个例外收在这个文件里，页面里就不用到处写 disable。
 */
export function useAsyncData<T>(
  key: string,
  loader: () => Promise<T>,
): { data: T | null; loading: boolean; reload: () => Promise<void> } {
  const loaderRef = useRef(loader);
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);

  // 每次渲染都把最新的 loader 放进 ref；effect 顺序保证它先于下面的取数执行
  useEffect(() => {
    loaderRef.current = loader;
  });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loaderRef.current());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 从 IndexedDB 读，setState 在 await 之后
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key 才是刷新依据
  }, [key]);

  return { data, loading, reload };
}