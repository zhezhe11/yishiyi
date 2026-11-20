/**
 * 本地偏好（§22.9 的用户可见控制）。
 *
 * 存在 localStorage —— 它们只影响这台设备的行为，
 * 不需要进数据库，也不该跟着同步跑到别的设备上去。
 */

import { useEffect, useState } from 'react';

const KEY = 'yishiyi.prefs';

export interface Prefs {
  /** 含他人姓名的记录一律不发（默认开） */
  thirdPartyNamePolicy: 'none' | 'keep';
  /** 心理状态类记录一律聚合（默认开） */
  aggregatePsychState: boolean;
  /** 记录每次外发的审计（默认开） */
  recordAudit: boolean;
  /** 发送前先给我看（默认关） */
  sendPreview: boolean;
  /** 日报每天展示几条（默认 10） */
  digestLimit: number;
  /** 日报每天几点自动更新；null = 打开日报页时更新 */
  digestRefreshHour: number | null;
}

export const DEFAULT_PREFS: Prefs = {
  thirdPartyNamePolicy: 'none',
  aggregatePsychState: true,
  recordAudit: true,
  sendPreview: false,
  digestLimit: 10,
  digestRefreshHour: null,
};

export function readPrefs(): Prefs {
  if (typeof localStorage === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) } : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writePrefs(prefs: Prefs): void {
  localStorage.setItem(KEY, JSON.stringify(prefs));
}

/** 组件里用：读写偏好 */
export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载后从 localStorage 同步一次，避免 SSR 与客户端不一致
    setPrefs(readPrefs());
  }, []);

  const update = (patch: Partial<Prefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writePrefs(next);
      return next;
    });
  };

  return [prefs, update];
}