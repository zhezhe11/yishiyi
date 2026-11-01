'use client';

import { useEffect, type ReactNode } from 'react';

export function Modal({
  open,
  title,
  sub,
  onClose,
  children,
  footer,
  width,
}: {
  open: boolean;
  title: string;
  sub?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <div
      className={`overlay${open ? ' open' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
    >
      {/* 设计稿的 .modal 自带 width:100% 和 max-width:520px；这里只放宽上限，
        窄屏时仍会自己收窄，不会顶出屏幕 */}
      <div className="modal" style={width ? { maxWidth: width } : undefined}>
        <div className="modal-h">
          <h3>{title}</h3>
          {sub ? <span className="sub">{sub}</span> : null}
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="modal-b">{children}</div>
        {footer ? <div className="modal-f">{footer}</div> : null}
      </div>
    </div>
  );
}