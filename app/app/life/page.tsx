'use client';

import FinanceView from '@/components/views/FinanceView';
import SocialView from '@/components/views/SocialView';
import GoalView from '@/components/views/GoalView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'finance', label: '财务' },
  { key: 'social', label: '人际' },
  { key: 'goal', label: '目标' },
];

export default function LifePage() {
  const [tab, select] = useTabParam('finance');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>生活</h1>
          <p>钱、人和目标 —— 日常运营的那部分</p>
        </div>
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={tab === t.key ? 'on' : ''}
            onClick={() => select(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'finance' ? <FinanceView />
      : tab === 'social' ? <SocialView />
      : tab === 'goal' ? <GoalView />
      : null}

      <ModuleTodos activeDomain={tab === 'finance' ? 'finance' : tab === 'social' ? 'social' : 'goal'} domains={['finance', 'social', 'goal']} label="生活" />
    </>
  );
}
