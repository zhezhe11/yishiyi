'use client';

import FitnessView from '@/components/views/FitnessView';
import StateView from '@/components/views/StateView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { Tabs } from '@/components/ui/Tabs';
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

      <Tabs items={TABS} value={tab} onChange={select} />

      {tab === 'training' ? <FitnessView />
      : tab === 'state' ? <StateView />
      : null}

      <ModuleTodos activeDomain={tab === 'training' ? 'sport' : 'state'} domains={['sport', 'body', 'state']} label="身体" />
    </>
  );
}
