'use client';

import { useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';

import './auth.css';

type Mode = 'login' | 'register';

export function LoginScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setError(null);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    const run = mode === 'login' ? login : register;
    const res = await run(email.trim(), password);
    if (!res.ok) {
      setError(res.error);
      setPending(false);
    }
    // 成功时不收 pending：组件即将被登录态替换
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-name">壹时一</span>
          <span className="auth-sub">GROWTH.OS</span>
        </div>

        <div className="auth-head">
          <h1>{mode === 'login' ? '登录' : '创建账号'}</h1>
          <p>
            {mode === 'login'
              ? '数据存在你自己的服务器上，换设备也能接着用。'
              : '注册即登录。本地阶段不发送验证邮件。'}
          </p>
        </div>

        <div className="seg auth-seg" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'on' : ''}
            onClick={() => switchMode('login')}
          >
            <span className="seg-label">登录</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'on' : ''}
            onClick={() => switchMode('register')}
          >
            <span className="seg-label">注册</span>
          </button>
        </div>

        <form className="auth-form" onSubmit={onSubmit}>
          <label className="auth-field">
            <span className="field-l">邮箱</span>
            <input
              className="input"
              type="email"
              required
              autoComplete="username"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label className="auth-field">
            <span className="field-l">
              密码
              {mode === 'register' && <span className="req">至少 8 位</span>}
            </span>
            <input
              className="input"
              type="password"
              required
              minLength={mode === 'register' ? 8 : undefined}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'login' ? '输入密码' : '设置一个密码'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <button className="btn btn-primary auth-submit" type="submit" disabled={pending}>
            {pending ? '处理中…' : mode === 'login' ? '登录' : '创建并登录'}
          </button>
        </form>

        <p className="auth-foot">
          登录状态保存在这台设备上，30 天后需要重新登录。
        </p>
      </div>
    </div>
  );
}
