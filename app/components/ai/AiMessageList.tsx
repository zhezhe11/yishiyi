'use client';

import { useEffect, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { DOMAIN_META } from '@/lib/local/presentation';
import { kindLabel } from '@/lib/domain/kind-labels';
import type { ChatMessage } from '@/lib/db/ai-sessions';
import type { Domain } from '@/lib/domain/types';
import type { ConvStatus } from './useAiConversation';

const STAGE_HINT: Partial<Record<ConvStatus, string>> = {
  creating: '正在准备…',
  parsing: '正在拆成结构化记录…',
  answering: '正在组织回答…',
  saving: '正在保存…',
};

function ThinkingBubble({ status }: { status: ConvStatus }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const hint = STAGE_HINT[status] ?? '正在思考…';
  return (
    <div className="ai-msg">
      <div className="ai-av thinking">AI</div>
      <div className="ai-text">
        <div className="ai-thinking">
          <span className="ai-typing"><i /><i /><i /></span>
          <span key={hint} className="ai-think-hint">{hint}</span>
          {elapsed >= 3 ? <span className="ai-think-time">{elapsed}s</span> : null}
        </div>
      </div>
    </div>
  );
}

export function AiMessageList({
  messages,
  status,
  busy,
  undoing,
  onUndo,
  empty,
}: {
  messages: ChatMessage[];
  status: ConvStatus;
  busy: boolean;
  undoing: string | null;
  onUndo: (recordId: string) => void;
  /** 空会话时的占位内容（建议问题、未配置提示等） */
  empty: React.ReactNode;
}) {
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  return (
    <div className="ai-thread" ref={threadRef} style={{ flex: 1, minHeight: 0 }}>
      <div className="ai-thread-inner">
        {messages.length === 0
          ? empty
          : messages.map((m, i) =>
              m.role === 'record' ? (
                <RecordMessage key={i} message={m} undoing={undoing} onUndo={onUndo} />
              ) : (
                <div key={i} className={`ai-msg ${m.role === 'user' ? 'me' : ''}`} style={{ whiteSpace: 'pre-wrap' }}>
                  <div className={`ai-av ${m.role === 'user' ? 'me' : ''}`}>
                    {m.role === 'user' ? '我' : 'AI'}
                  </div>
                  <div className="ai-text" style={m.error ? { color: 'var(--red)' } : undefined}>
                    {m.text}
                  </div>
                </div>
              ),
            )}
        {busy ? <ThinkingBubble status={status} /> : null}
      </div>
    </div>
  );
}

function RecordMessage({
  message,
  undoing,
  onUndo,
}: {
  message: ChatMessage;
  undoing: string | null;
  onUndo: (id: string) => void;
}) {
  const records = message.records ?? [];
  return (
    <div className="ai-msg">
      <div className="ai-av done">记</div>
      <div className="ai-text" style={{ flex: 1, minWidth: 0 }}>
        <div className="ai-records">
          <div className="ai-records-h">
            <Icon name="check" size={12} strokeWidth={2} />
            {message.text}
            {records.length > 0 ? ' · 已写进对应板块' : ''}
          </div>
          {records.map((r) => {
            const meta = DOMAIN_META[r.domain as Domain];
            return (
              <div className="ai-record" key={r.id}>
                <span className="t">{r.title ?? '未命名'}</span>
                <span className="badge b-gray">{meta?.label ?? r.domain} · {kindLabel(r.kind)}</span>
                <button
                  className="btn btn-sm"
                  disabled={undoing === r.id}
                  onClick={() => onUndo(r.id)}
                >
                  {undoing === r.id ? '撤销中…' : '撤销'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
