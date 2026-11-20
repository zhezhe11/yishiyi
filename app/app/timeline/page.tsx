'use client';

import TimelineView from '@/components/views/TimelineView';
import TrendsView from '@/components/views/TrendsView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'events', label: '事件' },
  { key: 'trends', label: '趋势' },
];

export default function TimelinePage() {
  const [tab, select] = useTabParam('events');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>时间线</h1>
          <p>事件与趋势 —— 一边回头看，一边往前看</p>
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

      {tab === 'events' ? <TimelineView />
      : tab === 'trends' ? <TrendsView />
      : null}

      <ModuleTodos activeDomain={tab === 'events' ? 'stage' : 'trend'} domains={['stage', 'trend']} label="时间线" />
    </>
  );
}
