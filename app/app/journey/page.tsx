'use client';

import CitiesView from '@/components/views/CitiesView';
import BooksView from '@/components/views/BooksView';
import { ModuleTodos } from '@/components/home/ModuleTodos';
import { Tabs } from '@/components/ui/Tabs';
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

      <Tabs items={TABS} value={tab} onChange={select} />

      {tab === 'cities' ? <CitiesView />
      : tab === 'books' ? <BooksView />
      : null}

      <ModuleTodos activeDomain={tab === 'cities' ? 'geo' : 'reading'} domains={['geo', 'reading']} label="足迹" />
    </>
  );
}
