'use client';

import { useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import type { LocalSource } from '@/lib/local/local-source';

import './migrate.css';

const flagKey = (userId: string) => `yishiyi.migrated.${userId}`;

/**
 * 浏览器里的旧数据 → 账号。
 *
 * 只在服务端模式出现；同一个账号迁移过一次就不再提示。
 * 重复导入是安全的（按 uuid 去重），所以「迁移」按钮不做二次确认。
 */
export function MigrateCard() {
  const { status, user } = useAuth();
  const { refresh } = useStore();
  const toast = useToast();
  const sourceRef = useRef<LocalSource | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'user' || !user) return;
    if (typeof localStorage !== 'undefined' && localStorage.getItem(flagKey(user.id))) return;

    let cancelled = false;
    (async () => {
      const { openLocalSource } = await import('@/lib/local/local-source');
      const src = await openLocalSource().catch(() => null);
      if (cancelled || !src) return;
      sourceRef.current = src;
      setTotal(src.total);
    })();

    return () => {
      cancelled = true;
    };
  }, [status, user]);

  if (!user || total === 0) return null;

  async function migrate() {
    const src = sourceRef.current;
    if (!src || !user) return;
    setBusy(true);
    setError(null);
    try {
      const bundle = await src.build();
      const res = await fetch('/api/migrate/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(bundle),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        imported?: { records?: number; entities?: number };
      };
      if (!res.ok || !data.ok) throw new Error(data.error ?? '导入失败');

      localStorage.setItem(flagKey(user.id), new Date().toISOString());
      await src.close();
      sourceRef.current = null;
      await refresh();
      setTotal(0);
      toast.show(`已迁移 ${data.imported?.records ?? 0} 条记录`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '迁移失败');
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    setTotal(0);
    void sourceRef.current?.close();
    sourceRef.current = null;
  }

  return (
    <div className="migrate-card" role="dialog" aria-label="迁移本机数据">
      <div className="migrate-head">
        <strong>本机有 {total} 条旧记录</strong>
        <button className="migrate-x" onClick={dismiss} aria-label="关闭">
          ×
        </button>
      </div>
      <p className="migrate-text">
        这些记录还躺在浏览器里。迁移到当前账号后，换设备也能看到；重复导入不会产生重复记录。
      </p>
      {error ? <p className="migrate-error">{error}</p> : null}
      <div className="migrate-actions">
        <button className="btn btn-sm btn-primary" onClick={() => void migrate()} disabled={busy}>
          {busy ? '迁移中…' : '迁移到账号'}
        </button>
        <button className="btn btn-sm btn-ghost" onClick={dismiss} disabled={busy}>
          稍后
        </button>
      </div>
    </div>
  );
}
