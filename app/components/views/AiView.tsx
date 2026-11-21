'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useAi } from '@/components/compare/CompareContext';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { listEntitiesWithCounts } from '@/lib/db/record-entities';
import { entityHref } from '@/lib/local/entity-route';
import { usePrefs } from '@/lib/local/prefs';
import { useAiConversation } from '@/components/ai/useAiConversation';
import { AiSessionList } from '@/components/ai/AiSessionList';
import { AiMessageList, type MentionEntity } from '@/components/ai/AiMessageList';
import { AiComposer } from '@/components/ai/AiComposer';
import type { InputMode } from '@/lib/ai/respond';

const SUGGESTIONS: Array<{ text: string; mode: 'record' | 'chat' }> = [
  { text: '今天练了肩，读了《原则》，学了 agent 技能', mode: 'record' },
  { text: '早上体重 70.4kg，跑了 5 公里用了 32 分钟', mode: 'record' },
  { text: '我去过哪些城市？', mode: 'chat' },
  { text: '我的睡眠和训练量有关系吗？', mode: 'chat' },
];

/**
 * 智能页 —— 组合层。
 *
 * 业务在 lib/ai/respond.ts（回合编排）和 useAiConversation（请求状态机）里；
 * 这里只负责把它们和三个展示组件接起来。
 */
export default function AiView() {
  const { records, status, db, userId, refresh } = useStore();
  const ai = useAi();
  const toast = useToast();
  const [prefs] = usePrefs();

  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<InputMode>('auto');
  const [withData, setWithData] = useState(true);

  const conv = useAiConversation({ db, userId, ai, records, prefs, refresh });
  const router = useRouter();

  // 回答里提到的地点、书、人 —— 让它们可点
  const { data: entities } = useAsyncData<MentionEntity[]>(
    `ai-entities:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      const rows = await listEntitiesWithCounts(db, { userId });
      return rows.map((e) => ({ id: e.id, name: e.name, type: e.type }));
    },
  );

  function openEntity(entity: MentionEntity) {
    router.push(entityHref(entity));
  }

  // 外部带原文跳进来（如日报「收进趋势」）
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('text');
    if (q) setDraft(q); // eslint-disable-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
  }, []);

  // 从日报点「回到对话」跳进来时，直接落到那条会话
  const { sessions: convSessions, activeId: convActiveId, selectSession } = conv;
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('session');
    if (!id || convActiveId === id) return;
    if (convSessions.some((s) => s.id === id)) selectSession(id);
  }, [convSessions, convActiveId, selectSession]);

  const ready = status === 'ready';

  function send(text?: string, force?: InputMode) {
    const q = (text ?? draft).trim();
    if (!q || conv.busy) return;
    setDraft('');
    void conv.send(q, force ?? mode, withData);
  }

  const activeTitle = conv.sessions.find((s) => s.id === conv.activeId)?.title ?? '新对话';

  return (
    <div style={{ display: 'flex', gap: 12, height: 'calc(100vh - 300px)', minHeight: 460 }}>
      <AiSessionList
        sessions={conv.sessions}
        activeId={conv.activeId}
        ready={ready}
        onSelect={conv.selectSession}
        onNew={conv.newChat}
        onRemove={(id) => void conv.removeSession(id)}
      />

      <div
        className="card"
        style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}
      >
        <div className="card-h" style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)' }}>
          <h3 style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeTitle}
          </h3>
          <span className="sub">{ai.ready ? ai.providerName : 'NO PROVIDER'}</span>
          <div className="right">
            {ai.ready ? (
              <label className="badge b-gray" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />
                引用我的数据
              </label>
            ) : (
              <span className="badge b-amber">未配置接入点</span>
            )}
          </div>
        </div>

        <AiMessageList
          messages={conv.messages}
          status={conv.status}
          progress={conv.progress}
          busy={conv.busy}
          undoing={conv.undoing}
          entities={entities ?? []}
          onOpenEntity={openEntity}
          onUndo={(id) => void conv.undoRecord(id).catch((e) => toast.show(e.message))}
          empty={
            <div className="ai-empty">
              <div className="ai-empty-mark"><Icon name="sparkle" size={22} /></div>
              <h4 style={{ marginTop: 12 }}>{ai.ready ? '说一件，或者问一句' : '还没有连上模型'}</h4>
              {ai.ready ? (
                <>
                  <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 480, marginInline: 'auto' }}>
                    说得像一件事，就拆成几条记录写进对应板块；问一个问题，就用你的数据回答。
                    分不清的时候它会自己判断，你也可以在下面手动切。
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 16, alignItems: 'center' }}>
                    {SUGGESTIONS.map((s) => (
                      <button key={s.text} className="chip" onClick={() => send(s.text, s.mode)} style={{ height: 26, fontSize: 12 }}>
                        {s.mode === 'record' ? '记 · ' : '问 · '}{s.text}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 420, marginInline: 'auto' }}>
                    这个视图走的是你自带的 Key（Anthropic / OpenAI 兼容 / 中转站都行）。
                    在「设置 › AI 连接」里填一个接入点就能用。
                  </p>
                  <div style={{ marginTop: 14, display: 'flex', justifyContent: 'center' }}>
                    <Link href="/settings?tab=providers" className="btn btn-primary">去配置接入点</Link>
                  </div>
                  <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 16 }}>配好之后，记录和提问都在这个框里。</p>
                </>
              )}
            </div>
          }
        />

        <AiComposer
          ai={ai}
          draft={draft}
          onDraft={setDraft}
          mode={mode}
          onMode={setMode}
          busy={conv.busy}
          status={conv.status}
          scope={conv.scope}
          onSend={() => send()}
          onCancel={conv.cancel}
        />
      </div>
    </div>
  );
}
