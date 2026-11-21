'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { type ReactNode } from 'react';

/**
 * 弹窗 —— 基于 Radix Dialog。
 *
 * 焦点圈在弹窗里、关闭后还给原处、Esc 只关最上面一层、背景不可滚，
 * 这些以前是自己写的一套，现在交给 Radix；外观仍由 .overlay / .modal 决定。
 */
export function Modal({
  open,
  title,
  sub,
  onClose,
  children,
  footer,
  width,
  onSubmit,
}: {
  open: boolean;
  title: string;
  sub?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** 弹窗里任何地方按 Ctrl/Cmd + Enter 都提交 —— 多行输入框里回车是换行，这个才是「保存」 */
  onSubmit?: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay open" />
        <Dialog.Content
          className="modal"
          style={width ? { maxWidth: width } : undefined}
          aria-describedby={undefined}
          onKeyDown={(e) => {
            if (onSubmit && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              onSubmit();
            }
          }}
        >
          <div className="modal-h">
            <Dialog.Title asChild>
              <h3>{title}</h3>
            </Dialog.Title>
            {sub ? (
              <Dialog.Description asChild>
                <span className="sub">{sub}</span>
              </Dialog.Description>
            ) : null}
            <Dialog.Close asChild>
              <button className="icon-btn" aria-label="关闭">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </Dialog.Close>
          </div>

          <div className="modal-b">{children}</div>
          {footer ? <div className="modal-f">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
