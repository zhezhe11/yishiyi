'use client';

import { useEffect, useRef, useState } from 'react';

import { ThinkingOrb, type OrbState } from 'thinking-orbs';

import { Icon } from '@/components/ui/Icon';
import { heatText } from '@/lib/sources/format';
import { DOMAIN_META } from '@/lib/local/presentation';
import { kindLabel } from '@/lib/domain/kind-labels';
import type { ChatMessage } from '@/lib/db/ai-sessions';
import type { AgentProgress } from '@/lib/agent/types';
import type { Domain } from '@/lib/domain/types';
import { splitMentions } from '@/lib/journal/mentions';
import type { ConvStatus } from './useAiConversation';

export interface MentionEntity {
  id: string;
  name: string;
  type: string;
}

/** 阶段 → 光球状态：让人一眼看出卡在哪一步，而不是笼统的「转圈」 */
const STAGE_ORB: Partial<Record<ConvStatus, OrbState>> = {
  creating: 'connecting',
  planning: 'connecting',
  searching: 'searching',
  verifying: 'searching',
  parsing: 'searching',
  answering: 'composing',
  saving: 'shaping',
};

const STAGE_HINT: Partial<Record<ConvStatus, string>> = {
  creating: '正在准备…',
  planning: '正在规划要查什么…',
  searching: '正在检索…',
  verifying: '正在核验来源…',
  parsing: '正在拆成结构化记录…',
  answering: '正在组织回答…',
  saving: '正在保存…',
};

function ThinkingBubble({
  status,
  found,
}: {
  status: ConvStatus;
  found?: number;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const base = STAGE_HINT[status] ?? '正在思考…';
  const hint =
    (status === 'searching' || status === 'verifying') && found ? `${base}已找到 ${found} 条` : base;
  return (
    <div className="ai-msg">
      <div className="ai-av thinking">AI</div>
      <div className="ai-text">
        <div className="ai-thinking">
          <ThinkingOrb
            state={STAGE_ORB[status] ?? 'breathing'}
            size={20}
            theme="auto"
            aria-label={hint}
          />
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
  progress,
  busy,
  undoing,
  entities,
  onUndo,
  onOpenEntity,
  empty,
}: {
  messages: ChatMessage[];
  entities: MentionEntity[];
  status: ConvStatus;
  /** agent 回合的细粒度进度（找到几条来源、第几轮） */
  progress?: AgentProgress | null;
  busy: boolean;
  undoing: string | null;
  onUndo: (recordId: string) => void;
  /** 回答里提到的实体：点一下跳到它的页面 */
  onOpenEntity: (entity: MentionEntity) => void;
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
                <div key={i} className={`ai-msg ${m.role === 'user' ? 'me' : ''}`}>
                  <div className={`ai-av ${m.role === 'user' ? 'me' : ''}`}>
                    {m.role === 'user' ? '我' : 'AI'}
                  </div>
                  <div
                    className="ai-text"
                    style={{ whiteSpace: 'pre-wrap', ...(m.error ? { color: 'var(--red)' } : {}) }}
                  >
                      {m.role === 'ai' && !m.error ? (
                        <>
                          <MentionText text={m.text} entities={entities} onOpen={onOpenEntity} />
                          <SourceList message={m} />
                        </>
                      ) : (
                        m.text
                      )}
                  </div>
                </div>
              ),
            )}
        {busy ? <ThinkingBubble status={status} found={progress?.found} /> : null}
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
                <span className="t">{r.title?.trim() || kindLabel(r.kind)}</span>
                <span className="badge b-gray">{meta?.label ?? r.domain} · {kindLabel(r.kind)}</span>
                {r.needsReview ? (
                  <span className="badge b-amber" title="模型对这条不太确定，建议点开核对">
                    待确认
                  </span>
                ) : null}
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
          {records.some((r) => r.needsReview) ? (
            <p className="ai-records-note">
              标「待确认」的是模型自己也没把握的（置信度低于 0.6）。已经记下了，
              但建议去「全部记录」核对一下字段。
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * 联网回答的来源列表 —— 每条都能点开原文。
 * 旧消息没有 sources 字段，这里直接不渲染。
 */
function SourceList({ message }: { message: ChatMessage }) {
  const sources = message.sources ?? [];
  if (sources.length === 0) return null;
  const meta = message.agent;

  return (
    <div className="ai-sources">
      <div className="ai-sources-h">来源 · {sources.length} 条</div>
      <ol>
        {sources.map((s, i) => (
          <li key={`${s.url}-${i}`}>
            <a href={s.url} target="_blank" rel="noreferrer noopener">
              <span className="n">{i + 1}</span>
              <span className="t">{s.title}</span>
              <span className="m">
                {s.site}
                {s.verdict ? ` · ${s.verdict}` : ''}
                {s.heat ? (
                  <>
                    {' · '}
                    <span style={{ color: 'var(--amber)' }}>{heatText(s.heat)}</span>
                  </>
                ) : null}
              </span>
            </a>
          </li>
        ))}
      </ol>
      {meta ? (
        <div className="ai-sources-f">
          检索 {meta.queries.length} 条查询 · {meta.rounds} 轮 · {meta.searchProvider}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 回答里提到的已知实体变成可点 —— 和日记里 [[词]] 的处理是同一套。
 * 城市跳到足迹的城市详情，其他实体跳到关联页。
 */
function MentionText({
  text,
  entities,
  onOpen,
}: {
  text: string;
  entities: MentionEntity[];
  onOpen: (entity: MentionEntity) => void;
}) {
  if (entities.length === 0) return <>{text}</>;

  const parts = splitMentions(text, entities);
  if (parts.every((p) => !p.id)) return <>{text}</>;

  return (
    <>
      {parts.map((part, i) => {
        if (!part.id) return <span key={i}>{part.text}</span>;
        const hit = entities.find((e) => e.id === part.id);
        const label = hit?.type === 'place' ? `打开「${part.text}」` : `查看「${part.text}」`;
        return (
          <button
            key={i}
            type="button"
            className={`ai-entity-link t-${hit?.type ?? 'other'}`}
            title={label}
            onClick={() => hit && onOpen(hit)}
          >
            {part.text}
          </button>
        );
      })}
    </>
  );
}
