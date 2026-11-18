'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * 打开着的弹窗栈。弹窗会叠（书籍详情上再开「导入 Markdown」），
 * Esc 只该关最上面那个 —— 以前每个弹窗都监听 Esc，一按两层全关。
 */
const stack: string[] = [];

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
  const id = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;

    stack.push(id);
    // 记住打开前的焦点，关掉时还给它 —— 键盘用户不至于被甩回页面顶部
    const previous = document.activeElement as HTMLElement | null;

    // 焦点放进弹窗面板，Tab 从弹窗里开始走。不自动聚焦输入框 ——
    // 详情类弹窗里的输入框在下面，手机上一聚焦就弹键盘；要聚焦的表单自己写 autoFocus
    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      panel.focus({ preventScroll: true });
    });

    // 背后的页面别跟着滚
    const scroller = document.querySelector<HTMLElement>('.scroll');
    scroller?.setAttribute('data-locked', '');

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || stack[stack.length - 1] !== id) return;
      // 输入法正在组字时的 Esc 是取消组字，不是关弹窗
      if (e.isComposing) return;
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      const i = stack.lastIndexOf(id);
      if (i !== -1) stack.splice(i, 1);
      if (stack.length === 0) scroller?.removeAttribute('data-locked');
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [open, id]);

  return (
    <div
      className={`overlay${open ? ' open' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
      aria-label={title}
      // 关着的弹窗不该还能被 Tab 走进去
      inert={!open}
    >
      {/* 设计稿的 .modal 自带 width:100% 和 max-width:520px；这里只放宽上限，
        窄屏时仍会自己收窄，不会顶出屏幕 */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal"
        style={width ? { maxWidth: width } : undefined}
        onKeyDown={(e) => {
          if (onSubmit && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            onSubmit();
          }
        }}
      >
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