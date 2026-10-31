'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { Icon, type IconName } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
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
  { href: '/records', label: '全部记录', icon: 'list', no: '02', group: 'workspace' },
  { href: '/body', label: '身体', icon: 'dumbbell', no: '03', group: 'workspace' },
  { href: '/growth', label: '成长', icon: 'bookOpen', no: '04', group: 'workspace' },
  { href: '/journey', label: '足迹', icon: 'pin', no: '05', group: 'workspace' },
  { href: '/life', label: '生活', icon: 'wallet', no: '06', group: 'workspace' },

  { href: '/timeline', label: '时间线', icon: 'timeline', no: '07', group: 'intelligence' },
  { href: '/ai', label: '智能', icon: 'sparkle', no: '08', group: 'intelligence' },

  { href: '/settings', label: '设置', icon: 'settings', no: '09', group: 'system' },
];

const GROUP_LABEL: Record<NavGroup, string> = {
  workspace: 'Workspace',
  intelligence: 'Intelligence',
  system: 'System',
};

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { records, status } = useStore();
  const toast = useToast();

  const current = NAV.find((n) => n.href === pathname) ?? NAV[0];
  const count = records.length;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">壹</div>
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

        <div className="side-foot">
          <div className="storage">
            <div className="storage-top">
              <span>本地数据</span>
              <i>{status === 'ready' ? 'LOCAL' : status === 'error' ? 'ERROR' : '…'}</i>
            </div>
            <div className="storage-bar">
              <i style={{ width: status === 'ready' ? '68%' : '12%' }} />
            </div>
            <div className="storage-sub">
              browser · {count} 条记录
            </div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="crumb">
            <span>工作台</span>
            <span className="sep">/</span>
            <b>{current.label}</b>
          </div>
          <div className="topbar-right">
            <div className="save-state">
              <i className="pulse" />
              已保存 <em>· 本机</em>
            </div>
            <button
              className="btn"
              onClick={() => toast.show('数据已存在这台设备的浏览器里')}
            >
              <Icon name="save" />
              保存
            </button>
            <button
              className="btn"
              onClick={() => toast.show('本地优先 —— 数据不出设备，暂无云端文件')}
            >
              <Icon name="folder" />
              打开
            </button>
            <div className="avatar">壹</div>
          </div>
        </header>

        <div className="scroll">
          <div className="wrap">
            <AiProvider>
              <CompareProvider>
                <RecordDetailProvider>
                  <section className="view active">{children}</section>
                  <CompareTray />
                </RecordDetailProvider>
              </CompareProvider>
            </AiProvider>
          </div>
        </div>
      </div>
    </div>
  );
}

function NavLink({ item, active }: { item: NavEntry; active: boolean }) {
  return (
    <Link href={item.href} className={`nav-item${active ? ' active' : ''}`}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
      <i className="dot">{item.no}</i>
    </Link>
  );
}