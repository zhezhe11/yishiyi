'use client';

import { Shell } from '@/components/shell/Shell';
import { LoginScreen } from '@/components/auth/LoginScreen';
import { MigrateCard } from '@/components/auth/MigrateCard';
import { useAuth } from '@/components/auth/AuthProvider';

/**
 * 账号门。
 *
 * 三种情况要分开：
 *   · checking —— 还没问完服务端，什么都不画，避免登录页闪一下
 *   · anon     —— 服务端在、没登录，只画登录页
 *   · offline / user —— 正常进应用
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();

  if (status === 'checking') return <div className="auth-screen" aria-busy="true" />;
  if (status === 'anon') return <LoginScreen />;
  return (
    <>
      <Shell>{children}</Shell>
      {status === 'user' ? <MigrateCard /> : null}
    </>
  );
}
