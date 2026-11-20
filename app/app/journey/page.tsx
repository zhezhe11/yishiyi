'use client';

import CitiesView from '@/components/views/CitiesView';
import BooksView from '@/components/views/BooksView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'cities', label: '城市' },
  { key: 'books', label: '书籍' },
];

export default function JourneyPage() {
  const [tab, select] = useTabParam('cities');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>足迹</h1>
          <p>去过的地方、读过的书</p>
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

      {tab === 'cities' ? <CitiesView />
      : tab === 'books' ? <BooksView />
      : null}

      <ModuleTodos activeDomain={tab === 'cities' ? 'geo' : 'reading'} domains={['geo', 'reading']} label="足迹" />
    </>
  );
}
