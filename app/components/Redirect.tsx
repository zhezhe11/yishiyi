'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * 旧地址跳转 —— 页面合并后，老的链接不能 404。
 * 用客户端跳转而不是服务端 redirect()，静态导出下更稳。
 */
export function Redirect({ to }: { to: string }) {
  const router = useRouter();

  useEffect(() => {
    router.replace(to);
  }, [router, to]);

  return (
    <div className="page-head">
      <div>
        <h1>正在跳转…</h1>
        <p>{to}</p>
      </div>
    </div>
  );
}