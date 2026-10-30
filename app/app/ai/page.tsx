'use client';

import Link from 'next/link';
import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useStore } from '@/lib/local/store';
import { fmtDay } from '@/lib/local/derive';

interface Message {
  role: 'user' | 'ai';
  text: string;
}

export default function AiPage() {
  const { records, status } = useStore();
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);

  const ready = status === 'ready';
  const total = records.length;

  function send() {
    const text = draft.trim();
    if (!text) return;
    setMessages((m) => [
      ...m,
      { role: 'user', text },
      {
        role: 'ai',
        text:
          '还没有配置模型接入点。这个视图需要你自己的 API Key 才能对话。\n\n' +
          '如果你只是想「把一段话变成结构化记录」，可以直接用左边的「需求分析」—— 那个是纯本地规则，不需要 Key。',
      },
    ]);
    setDraft('');
  }

  return (
    <div className="ai-main" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="page-head">
        <div>
          <h1>AI 助手</h1>
          <p>用你自己的接入点，问它关于你数据的问题</p>
        </div>
        <div className="actions">
          <Link href="/analyze" className="btn btn-primary">
            <Icon name="sparkle" strokeWidth={1.8} />
            去需求分析
          </Link>
        </div>
      </div>

      <div
        className="card pad"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          minHeight: 420,
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <div
          className="card-h"
          style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)' }}
        >
          <h3>对话</h3>
          <span className="sub">NO PROVIDER</span>
          <div className="right">
            <span className="badge b-amber">未配置接入点</span>
          </div>
        </div>

        <div className="ai-thread" style={{ flex: 1, overflowY: 'auto', padding: '20px' }}>
          {messages.length === 0 ? (
            <div className="ai-empty" style={{ padding: '32px 8px' }}>
              <div className="ai-empty-mark">
                <Icon name="sparkle" size={22} />
              </div>
              <h4 style={{ marginTop: 12 }}>还没有连上模型</h4>
              <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 420 }}>
                这个视图走的是你自带的 Key（Anthropic / OpenAI 兼容 / 中转站都行）。
                在「设置」里填一个接入点就能用。
              </p>
              <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 14 }}>
                现在库里有 {ready ? total : '…'} 条记录
                {ready ? ` · 最近更新 ${fmtDay(new Date())}` : ''}
              </p>
            </div>
          ) : (
            messages.map((m, i) => (
              <div
                key={i}
                className={`ai-msg ${m.role === 'user' ? 'me' : ''}`}
                style={{ whiteSpace: 'pre-wrap' }}
              >
                <div className={`ai-av ${m.role === 'user' ? 'me' : ''}`}>
                  {m.role === 'user' ? '我' : 'AI'}
                </div>
                <div className="ai-text">{m.text}</div>
              </div>
            ))
          )}
        </div>

        <div className="ai-composer" style={{ borderTop: '1px solid var(--line)' }}>
          <textarea
            className="ai-input"
            rows={2}
            placeholder="问点什么，比如「这个月我练了几次」…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
            }}
          />
          <button className="ai-send" onClick={send} aria-label="发送">
            <Icon name="chevronRight" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}