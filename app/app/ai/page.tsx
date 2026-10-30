'use client';

import AnalyzeView from '@/components/views/AnalyzeView';
import AiView from '@/components/views/AiView';
import { useTabParam } from '@/lib/local/use-tab';

const TABS = [
  { key: 'analyze', label: '需求分析' },
  { key: 'chat', label: 'AI 助手' },
];

export default function AiPage() {
  const [tab, select] = useTabParam('analyze');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>智能</h1>
          <p>把一段话变成记录，或者问它关于你数据的问题</p>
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

      {tab === 'analyze' ? <AnalyzeView />
      : tab === 'chat' ? <AiView />
      : null}
    </>
  );
}
