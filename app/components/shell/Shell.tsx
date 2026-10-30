'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { Icon, type IconName } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';

interface NavEntry {
  href: string;
  label: string;
  icon: IconName;
  no: string;
  group: NavGroup;
}

type NavGroup = 'workspace' | 'life' | 'intelligence' | 'system';

const NAV: NavEntry[] = [
  { href: '/', label: '总览', icon: 'grid', no: '01', group: 'workspace' },
  { href: '/fitness', label: '健身', icon: 'dumbbell', no: '02', group: 'workspace' },
  { href: '/state', label: '状态', icon: 'clock', no: '03', group: 'workspace' },
  { href: '/learning', label: '学习', icon: 'bookOpen', no: '04', group: 'workspace' },
  { href: '/cities', label: '城市足迹', icon: 'pin', no: '05', group: 'workspace' },
  { href: '/books', label: '书籍', icon: 'book', no: '06', group: 'workspace' },

  { href: '/finance', label: '财务', icon: 'wallet', no: '07', group: 'life' },
  { href: '/social', label: '人际', icon: 'users', no: '08', group: 'life' },
  { href: '/goal', label: '目标习惯', icon: 'check', no: '09', group: 'life' },
  { href: '/work', label: '作品', icon: 'copy', no: '10', group: 'life' },

  { href: '/trends', label: '未来趋势', icon: 'trend', no: '11', group: 'intelligence' },
  { href: '/timeline', label: '事件时间线', icon: 'timeline', no: '12', group: 'intelligence' },
  { href: '/analyze', label: '需求分析', icon: 'sparkle', no: '13', group: 'intelligence' },
  { href: '/ai', label: 'AI 助手', icon: 'sparkle', no: '14', group: 'intelligence' },

  { href: '/import', label: '导入', icon: 'download', no: '15', group: 'system' },
  { href: '/inbox', label: '待确认', icon: 'inbox', no: '16', group: 'system' },
  { href: '/settings', label: '设置', icon: 'settings', no: '17', group: 'system' },
];

const GROUP_LABEL: Record<NavGroup, string> = {
  workspace: 'Workspace',
  life: 'Life',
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
            <section className="view active">{children}</section>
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