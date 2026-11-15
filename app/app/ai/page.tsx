'use client';

import RecordView from '@/components/views/RecordView';
import AiView from '@/components/views/AiView';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'record', label: '智能记录' },
  { key: 'chat', label: '对话' },
];

export default function AiPage() {
  const [tab, select] = useTabParam('record');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>智能</h1>
          <p>说一段话，它自己拆成几条记录；或者问它关于你数据的问题</p>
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

      {tab === 'record' ? <RecordView />
      : tab === 'chat' ? <AiView />
      : null}
    </>
  );
}
