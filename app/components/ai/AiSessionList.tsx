'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { relativeTime } from '@/lib/local/derive';
import type { SessionSummary } from '@/lib/db/ai-sessions';

export function AiSessionList({
  sessions,
  activeId,
  ready,
  onSelect,
  onNew,
  onRemove,
}: {
  sessions: SessionSummary[];
  activeId: string | null;
  ready: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRemove: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <aside
      className="ai-sessions"
      style={{
        width: 210,
        flex: '0 0 210px',
        display: 'flex',
        flexDirection: 'column',
        border: '1px solid var(--line)',
        borderRadius: 'var(--r-md)',
        background: '#121715',
        overflow: 'hidden',
      }}
    >
      <div style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
        <button className="btn btn-sm btn-primary" style={{ width: '100%' }} onClick={onNew} disabled={!ready}>
          <Icon name="plus" strokeWidth={2} />
          新对话
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 6px' }}>
        {sessions.length === 0 ? (
          <p style={{ fontSize: 12, color: 'var(--txt-3)', padding: '10px 8px', lineHeight: 1.6 }}>
            还没有会话。发第一条消息就会自动建一个。
          </p>
        ) : (
          sessions.map((s) => (
            <div
              key={s.id}
              onClick={() => {
                onSelect(s.id);
                setConfirming(null);
              }}
              style={{
                padding: '7px 8px',
                borderRadius: 6,
                cursor: 'pointer',
                background: s.id === activeId ? 'rgba(31,111,92,.10)' : 'transparent',
                borderLeft: s.id === activeId ? '2px solid var(--blue)' : '2px solid transparent',
                marginBottom: 2,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{
                    fontSize: 12,
                    flex: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {s.title}
                </span>
                {confirming === s.id ? (
                  <button
                    className="btn btn-sm"
                    style={{ height: 20, padding: '0 6px', fontSize: 11, color: 'var(--red)' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(s.id);
                      setConfirming(null);
                    }}
                  >
                    确认删
                  </button>
                ) : (
                  <button
                    aria-label="删除会话"
                    title="删除这个会话"
                    style={{ color: 'var(--txt-3)', display: 'inline-flex', opacity: 0.7 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirming(s.id);
                    }}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 2 }}>
                {s.count} 条 · {relativeTime(new Date(s.updated_at))}
              </div>
            </div>
          ))
        )}
      </div>

      <div style={{ padding: '8px 10px', borderTop: '1px solid var(--line)', fontSize: 11, color: 'var(--txt-3)' }}>
        共 {sessions.length} 个会话
      </div>
    </aside>
  );
}
