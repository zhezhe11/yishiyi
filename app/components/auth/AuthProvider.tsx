'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { callAuth, userFrom, type AuthUser } from '@/lib/auth/client';

/**
 * checking —— 正在问服务端（避免登录页闪一下）
 * offline  —— 没有账号服务（静态包 / 服务端没起来），按本地模式继续
 * anon     —— 服务端在，但没登录
 * user     —— 已登录
 */
export type AuthStatus = 'checking' | 'offline' | 'anon' | 'user';

export type SubmitResult = { ok: true } | { ok: false; error: string };

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  login(email: string, password: string): Promise<SubmitResult>;
  register(email: string, password: string): Promise<SubmitResult>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('checking');
  const [user, setUser] = useState<AuthUser | null>(null);

  const refresh = useCallback(async () => {
    const res = await callAuth('/api/auth/me');
    if (res.kind !== 'json') {
      setStatus('offline');
      setUser(null);
      return;
    }
    const u = res.status === 200 ? userFrom(res.data) : null;
    setUser(u);
    setStatus(u ? 'user' : 'anon');
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 网络请求，setState 在 await 之后
    void refresh();
  }, [refresh]);

  // 任意数据请求撞上 401 时（会话过期 / 在别处登出），退回登录页
  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setStatus('anon');
    };
    window.addEventListener('yishiyi:unauthorized', onUnauthorized);
    return () => window.removeEventListener('yishiyi:unauthorized', onUnauthorized);
  }, []);

  const submit = useCallback(
    async (path: string, email: string, password: string): Promise<SubmitResult> => {
      const res = await callAuth(path, { email, password });
      if (res.kind === 'html') return { ok: false, error: '这个版本没有账号服务' };
      if (res.kind === 'network') return { ok: false, error: '连不上服务端，检查网络或服务是否在运行' };
      if (res.status >= 400) {
        const msg = typeof res.data.error === 'string' ? res.data.error : '操作失败，请重试';
        return { ok: false, error: msg };
      }
      const u = userFrom(res.data);
      if (!u) return { ok: false, error: '服务端返回的数据不完整' };
      setUser(u);
      setStatus('user');
      return { ok: true };
    },
    [],
  );

  const login = useCallback(
    (email: string, password: string) => submit('/api/auth/login', email, password),
    [submit],
  );
  const register = useCallback(
    (email: string, password: string) => submit('/api/auth/register', email, password),
    [submit],
  );

  const logout = useCallback(async () => {
    await callAuth('/api/auth/logout');
    setUser(null);
    setStatus('anon');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, register, logout, refresh }),
    [status, user, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return ctx;
}
