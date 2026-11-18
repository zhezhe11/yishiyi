'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Icon, type IconName } from '@/components/ui/Icon';
import { AiProvider, CompareProvider } from '@/components/compare/CompareContext';
import { CompareTray } from '@/components/compare/CompareTray';
import { RecordDetailProvider } from '@/components/record/RecordDetail';
import { useStore } from '@/lib/local/store';

interface NavEntry {
  href: string;
  label: string;
  icon: IconName;
  no: string;
  group: NavGroup;
}

type NavGroup = 'workspace' | 'intelligence' | 'system';

const NAV: NavEntry[] = [
  { href: '/', label: '总览', icon: 'grid', no: '01', group: 'workspace' },
  { href: '/ai', label: '智能', icon: 'sparkle', no: '02', group: 'workspace' },
  { href: '/digest', label: '日报', icon: 'inbox', no: '03', group: 'workspace' },
  { href: '/records', label: '全部记录', icon: 'list', no: '04', group: 'workspace' },
  { href: '/body', label: '身体', icon: 'dumbbell', no: '05', group: 'workspace' },
  { href: '/growth', label: '成长', icon: 'bookOpen', no: '06', group: 'workspace' },
  { href: '/journey', label: '足迹', icon: 'pin', no: '07', group: 'workspace' },
  { href: '/life', label: '生活', icon: 'wallet', no: '08', group: 'workspace' },

  { href: '/timeline', label: '时间线', icon: 'timeline', no: '09', group: 'intelligence' },
  { href: '/entities', label: '关联', icon: 'users', no: '10', group: 'intelligence' },

  { href: '/settings', label: '设置', icon: 'settings', no: '11', group: 'system' },
];

const GROUP_LABEL: Record<NavGroup, string> = {
  workspace: '工作台',
  intelligence: '分析',
  system: '系统',
};

const TAB_NAV: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: '总览', icon: 'grid' },
  { href: '/records', label: '记录', icon: 'list' },
  { href: '/ai', label: '智能', icon: 'sparkle' },
  { href: '/digest', label: '日报', icon: 'inbox' },
  { href: '/settings', label: '设置', icon: 'settings' },
];

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { status, error } = useStore();
  const [moreOpen, setMoreOpen] = useState(false);

  const current = NAV.find((n) => n.href === pathname) ?? NAV[0];
  const secondary = NAV.filter((n) => !TAB_NAV.some((t) => t.href === n.href));
  const moreActive = secondary.some((n) => n.href === pathname);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Image src="/logo.png" alt="壹时一" width={32} height={32} priority />
          </div>
          <div className="brand-txt">
            <strong>壹时一</strong>
            <span>GROWTH.OS</span>
          </div>
        </div>

        <nav className="nav">
          {(Object.keys(GROUP_LABEL) as NavGroup[]).map((group, i) => (
            <div key={group}>
              <div className="nav-label" style={i > 0 ? { paddingTop: 18 } : undefined}>
                {GROUP_LABEL[group]}
              </div>
              {NAV.filter((n) => n.group === group).map((item) => (
                <NavLink key={item.href} item={item} active={item.href === pathname} />
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="crumb">
            <span>工作台</span>
            <span className="sep">/</span>
            <b>{current.label}</b>
          </div>
          <div className="topbar-right">
            <div className="avatar">壹</div>
          </div>
        </header>

        <div className="scroll">
          <div className="wrap">
            <AiProvider>
              <CompareProvider>
                <RecordDetailProvider>
                  <section className="view active">
                    {/* 数据库就绪前统一给骨架，而不是每页各自闪一个「正在打开数据库」标题 ——
                        骨架和真实布局同形，就绪时内容是「填进来」而不是「跳出来」 */}
                    {status === 'loading' ? <PageSkeleton /> : null}
                    {status === 'error' ? <DbError message={error} /> : null}
                    {/* 页面始终挂着（Next 要能渲染到这一段），只是就绪前不显示 */}
                    <div style={{ display: status === 'ready' ? 'contents' : 'none' }}>
                      {children}
                    </div>
                  </section>
                  <CompareTray />
                </RecordDetailProvider>
              </CompareProvider>
            </AiProvider>
          </div>
        </div>
      </div>

      <nav className="mobile-tabbar" aria-label="移动端导航">
        {TAB_NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={pathname === item.href ? 'on' : undefined}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        ))}
        <button
          type="button"
          className={moreActive || moreOpen ? 'on' : undefined}
          aria-expanded={moreOpen}
          aria-label="更多页面"
          onClick={() => setMoreOpen((v) => !v)}
        >
          <Icon name="folder" />
          <span>更多</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="mobile-sheet" role="dialog" aria-label="全部页面">
          <button
            type="button"
            className="mobile-sheet-scrim"
            aria-label="关闭全部页面"
            onClick={() => setMoreOpen(false)}
          />
          <div className="mobile-sheet-panel">
            <div className="mobile-sheet-h">
              <b>全部页面</b>
              <button type="button" onClick={() => setMoreOpen(false)}>
                关闭
              </button>
            </div>
            <div className="mobile-sheet-grid">
              {secondary.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={pathname === item.href ? 'on' : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NavLink({ item, active }: { item: NavEntry; active: boolean }) {
  return (
    <Link href={item.href} className={`nav-item${active ? ' active' : ''}`}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
    </Link>
  );
}
function PageSkeleton() {
  return (
    <div className="skel" aria-busy="true" aria-label="正在载入">
      <div className="skel-head">
        <i style={{ width: 180, height: 22 }} />
        <i style={{ width: 260, height: 12 }} />
      </div>
      <div className="skel-card" style={{ height: 188 }} />
      <div className="skel-row">
        <div className="skel-card" style={{ height: 132 }} />
        <div className="skel-card" style={{ height: 132 }} />
      </div>
      <div className="skel-card" style={{ height: 220 }} />
    </div>
  );
}

function DbError({ message }: { message?: string }) {
  return (
    <div className="page-head">
      <div>
        <h1>数据库打不开</h1>
        <p>
          可能是浏览器禁用了 IndexedDB，无痕模式下也会这样。
          {message ? <span style={{ display: 'block', marginTop: 6 }}>{message}</span> : null}
        </p>
      </div>
    </div>
  );
}
