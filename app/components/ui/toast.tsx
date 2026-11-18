'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastApi {
  /**
   * 弹一条提示。带 action 时多一个按钮（通常是「撤销」），并停留更久 ——
   * 能撤销的操作就不必事先确认，点错了当场改回来，比每次弹确认框顺手
   */
  show: (text: string, action?: ToastAction) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState<string | null>(null);
  const [action, setAction] = useState<ToastAction | null>(null);
  const timer = useRef<number | null>(null);

  const hide = useCallback(() => {
    setText(null);
    setAction(null);
  }, []);

  const show = useCallback(
    (next: string, act?: ToastAction) => {
      setText(next);
      setAction(act ?? null);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(hide, act ? 4500 : 2200);
    },
    [hide],
  );

  const value = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className={`toast${text ? ' show' : ''}`} role="status" aria-live="polite">
        <i className="dot" />
        <span>{text ?? ''}</span>
        {action ? (
          <button
            type="button"
            className="toast-action"
            onClick={() => {
              action.run();
              if (timer.current !== null) window.clearTimeout(timer.current);
              hide();
            }}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast 必须在 ToastProvider 内使用');
  return ctx;
}