'use client';

import Link from 'next/link';
import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { fmtDay } from '@/lib/local/derive';

interface Message {
  role: 'user' | 'ai';
  text: string;
}

const MAX_LEN = 500;

export default function AiView() {
  const { records, status } = useStore();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);

  const ready = status === 'ready';
  const total = records.length;
  const canSend = draft.trim().length > 0;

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
          '如果你只是想「把一段话变成结构化记录」，切到左边的「需求分析」—— 那个是纯本地规则，不需要 Key。',
      },
    ]);
    setDraft('');
  }

  return (
    <div
      className="ai-main"
      style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}
    >
      <div className="view-tools">
        <Link href="/ai?tab=analyze" className="btn btn-primary">
          <Icon name="sparkle" strokeWidth={1.8} />
          去需求分析
        </Link>
      </div>

      <div
        className="card"
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: 'calc(100vh - 300px)',
          minHeight: 460,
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

        <div className="ai-thread" style={{ flex: 1, minHeight: 0 }}>
          <div className="ai-thread-inner">
            {messages.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty-mark">
                  <Icon name="sparkle" size={22} />
                </div>
                <h4 style={{ marginTop: 12 }}>还没有连上模型</h4>
                <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 420, marginInline: 'auto' }}>
                  这个视图走的是你自带的 Key（Anthropic / OpenAI 兼容 / 中转站都行）。
                  在「设置 › AI 连接」里填一个接入点就能用。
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
        </div>

        <div className="ai-compose">
          <div className="ai-composer">
            <textarea
              className="ai-input"
              rows={2}
              maxLength={MAX_LEN}
              placeholder="问点什么，或者让它读一遍你的数据…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="ai-tools">
              <button
                className="ai-tool"
                type="button"
                onClick={() => toast.show('引用数据范围还没接上 —— 需要先配置接入点')}
              >
                <Icon name="clip" strokeWidth={1.8} />
                引用数据
              </button>
              <button
                className="ai-tool"
                type="button"
                onClick={() => toast.show('附件上传还没做')}
              >
                <Icon name="upload" strokeWidth={1.8} />
                附件
              </button>
              <span className="ai-count">
                {draft.length} / {MAX_LEN}
              </span>
              <button
                className="ai-send"
                type="button"
                onClick={send}
                disabled={!canSend}
                aria-label="发送"
              >
                <Icon name="send" strokeWidth={2} />
              </button>
            </div>
          </div>

          <div className="ai-note">
            <Icon name="lock" strokeWidth={1.9} />
            AI 只读取你勾选的数据 · 本轮对话不会用于训练
          </div>
        </div>
      </div>
    </div>
  );
}