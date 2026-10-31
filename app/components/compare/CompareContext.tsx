'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { loadAiContext, type AiContext } from '@/lib/local/ai';
import { useStore } from '@/lib/local/store';
import type { SeriesPoint } from '@/lib/analysis/correlation';
import type { Domain } from '@/lib/domain/types';

/* ------------------------------------------------------------------ */
/* 模型接入上下文                                                       */
/* ------------------------------------------------------------------ */

const AiCtx = createContext<AiState | null>(null);

export interface AiState extends AiContext {
  /** 设置页保存接入点后调用，让 AI 视图立刻用上新配置 */
  reload: () => Promise<void>;
}

export function AiProvider({ children }: { children: ReactNode }) {
  const { db, userId, status } = useStore();
  const [ctx, setCtx] = useState<AiContext>({
    ready: false,
    provider: null,
    providerName: '',
    tier: 'semi',
    models: {},
  });

  const reload = useCallback(async () => {
    if (!db || !userId) return;
    const next = await loadAiContext(db, userId);
    setCtx(next);
  }, [db, userId]);

  useEffect(() => {
    if (status !== 'ready') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 从本地库读，setState 在 await 之后
    void reload();
  }, [status, reload]);

  const value = useMemo<AiState>(() => ({ ...ctx, reload }), [ctx, reload]);

  return <AiCtx.Provider value={value}>{children}</AiCtx.Provider>;
}

export function useAi(): AiState {
  const ctx = useContext(AiCtx);
  if (!ctx) throw new Error('useAi 必须在 AiProvider 内使用');
  return ctx;
}

/* ------------------------------------------------------------------ */
/* 对比台                                                               */
/* ------------------------------------------------------------------ */

export interface CompareItem {
  id: string;
  domain: Domain;
  /** 短标签，如「训练量」 */
  label: string;
  /** 更完整的说明，用于 tooltip 与提示词 */
  detail: string;
  /** 该项对应的日序列 —— 相关性靠它算 */
  series: SeriesPoint[];
  /** 数值型摘要，如「月均 42 公里」 */
  summary?: string;
}

interface CompareState {
  items: CompareItem[];
  add: (item: CompareItem) => void;
  remove: (id: string) => void;
  clear: () => void;
  has: (id: string) => boolean;
  toggle: (item: CompareItem) => void;
}

const CompareCtx = createContext<CompareState | null>(null);

export const MAX_COMPARE = 4;

export function CompareProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CompareItem[]>([]);

  const has = useCallback((id: string) => items.some((i) => i.id === id), [items]);

  const add = useCallback((item: CompareItem) => {
    setItems((prev) => {
      if (prev.some((i) => i.id === item.id)) return prev;
      // 满了就把最早的挤掉
      const next = [...prev, item];
      return next.length > MAX_COMPARE ? next.slice(next.length - MAX_COMPARE) : next;
    });
  }, []);

  const remove = useCallback((id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const clear = useCallback(() => setItems([]), []);

  const toggle = useCallback((item: CompareItem) => {
    setItems((prev) => {
      if (prev.some((i) => i.id === item.id)) {
        return prev.filter((i) => i.id !== item.id);
      }
      const next = [...prev, item];
      return next.length > MAX_COMPARE ? next.slice(next.length - MAX_COMPARE) : next;
    });
  }, []);

  const value = useMemo(
    () => ({ items, add, remove, clear, has, toggle }),
    [items, add, remove, clear, has, toggle],
  );

  return <CompareCtx.Provider value={value}>{children}</CompareCtx.Provider>;
}

export function useCompare(): CompareState {
  const ctx = useContext(CompareCtx);
  if (!ctx) throw new Error('useCompare 必须在 CompareProvider 内使用');
  return ctx;
}
