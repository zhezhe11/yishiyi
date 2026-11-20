'use client';

import FitnessView from '@/components/views/FitnessView';
import StateView from '@/components/views/StateView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'training', label: '训练' },
  { key: 'state', label: '状态' },
];

export default function BodyPage() {
  const [tab, select] = useTabParam('training');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>身体</h1>
          <p>训练、体重与身心状态 —— 放在一页才看得出关系</p>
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

      {tab === 'training' ? <FitnessView />
      : tab === 'state' ? <StateView />
      : null}

      <ModuleTodos activeDomain={tab === 'training' ? 'sport' : 'state'} domains={['sport', 'body', 'state']} label="身体" />
    </>
  );
}
