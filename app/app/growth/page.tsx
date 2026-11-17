'use client';

import LearningView from '@/components/views/LearningView';
import WorkView from '@/components/views/WorkView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'learning', label: '学习' },
  { key: 'work', label: '作品' },
];

export default function GrowthPage() {
  const [tab, select] = useTabParam('learning');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>成长</h1>
          <p>学了什么、会了什么、做出了什么</p>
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

      {tab === 'learning' ? <LearningView />
      : tab === 'work' ? <WorkView />
      : null}

      <ModuleTodos domains={['skill', 'work']} label="成长" />
    </>
  );
}
