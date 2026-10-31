'use client';

import Link from 'next/link';
import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useAi } from '@/components/compare/CompareContext';
import { ask, buildDataContext } from '@/lib/local/ai';
import { useStore } from '@/lib/local/store';

interface Message {
  role: 'user' | 'ai';
  text: string;
  error?: boolean;
}

const SUGGESTIONS = [
  '我去过哪些城市？',
  '这个月我练了几次？',
  '我的睡眠和训练量有关系吗？',
  '根据我的记录，推测一下接下来几个月的趋势',
];

export default function AiView() {
  const { records, status } = useStore();
  const ai = useAi();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [withData, setWithData] = useState(true);
  const [busy, setBusy] = useState(false);

  const ready = status === 'ready';
  const canSend = draft.trim().length > 0 && !busy;

  async function send(text?: string) {
    const q = (text ?? draft).trim();
    if (!q || busy) return;

    setMessages((m) => [...m, { role: 'user', text: q }]);
    setDraft('');
    setBusy(true);

    try {
      const context = withData
        ? `\n\n以下是用户本地的数据（只读，用于回答问题）：\n${buildDataContext(records)}`
        : '';

      const res = await ask(ai, {
        purpose: 'analyze',
        system: [
          '你在帮用户解读他自己记录的人生数据。',
          '事实类问题：只根据给出的数据回答，数据里没有的就直说没有，不要编。',
          '如果用户问的是趋势、预测或"接下来可能会怎样"，可以基于已有数据做推断，',
          '但必须明确写成「推测」而不是既成事实，并说明依据是哪几条记录。',
          '中文回答，简洁；需要时用分点，不要长篇大论。',
        ].join(''),
        messages: [{ role: 'user', content: q + context }],
        maxTokens: 1600,
      });

      setMessages((m) => [
        ...m,
        res.ok
          ? { role: 'ai', text: res.text }
          : { role: 'ai', text: res.error, error: true },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ai-main" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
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
          <span className="sub">{ai.ready ? ai.providerName : 'NO PROVIDER'}</span>
          <div className="right">
            {ai.ready ? (
              <label
                className="badge b-gray"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={withData}
                  onChange={(e) => setWithData(e.target.checked)}
                />
                引用我的数据
              </label>
            ) : (
              <span className="badge b-amber">未配置接入点</span>
            )}
          </div>
        </div>

        <div className="ai-thread" style={{ flex: 1, minHeight: 0 }}>
          <div className="ai-thread-inner">
            {messages.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty-mark">
                  <Icon name="sparkle" size={22} />
                </div>
                <h4 style={{ marginTop: 12 }}>
                  {ai.ready ? '问点什么' : '还没有连上模型'}
                </h4>
                {ai.ready ? (
                  <>
                    <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 460, marginInline: 'auto' }}>
                      模型会连同你勾选的数据一起回答。它看不到你的数据库，只能看到发过去的那部分。
                    </p>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        marginTop: 16,
                        alignItems: 'center',
                      }}
                    >
                      {SUGGESTIONS.map((s) => (
                        <button
                          key={s}
                          className="chip"
                          onClick={() => void send(s)}
                          style={{ height: 26, fontSize: 12 }}
                        >
                          {s}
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
                    <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 14 }}>
                      现在库里有 {ready ? records.length : '…'} 条记录
                    </p>
                    <div style={{ marginTop: 14, display: 'flex', justifyContent: 'center' }}>
                      <Link href="/settings?tab=providers" className="btn btn-primary">
                        去配置接入点
                      </Link>
                    </div>
                    <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 16 }}>
                      不想配 Key 的话，切到左边的「需求分析」——
                      那个是纯本地规则，不需要任何模型。
                    </p>
                  </>
                )}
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
                  <div className="ai-text" style={m.error ? { color: 'var(--red)' } : undefined}>
                    {m.text}
                  </div>
                </div>
              ))
            )}
            {busy ? (
              <div className="ai-msg">
                <div className="ai-av">AI</div>
                <div className="ai-text" style={{ color: 'var(--txt-3)' }}>
                  正在想…
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="ai-compose">
          <div className="ai-composer">
            <textarea
              className="ai-input"
              rows={2}
              maxLength={500}
              placeholder={
                ai.ready
                  ? '问点什么，比如「这个月我练了几次」…'
                  : '配置接入点后才能对话'
              }
              value={draft}
              disabled={!ai.ready}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="ai-tools">
              <button
                className="ai-tool"
                type="button"
                onClick={() => toast.show('选具体的数据范围还没接上 —— 现在是最近 60 条')}
              >
                <Icon name="clip" strokeWidth={1.8} />
                引用数据
              </button>
              <span className="ai-count">{draft.length} / 500</span>
              <button
                className="ai-send"
                type="button"
                onClick={() => void send()}
                disabled={!canSend || !ai.ready}
                aria-label="发送"
              >
                <Icon name="send" strokeWidth={2} />
              </button>
            </div>
          </div>

          <div className="ai-note">
            <Icon name="lock" strokeWidth={1.9} />
            {ai.ready
              ? '只发送你勾选的数据 · 请确认该服务商的留存与训练政策'
              : '配置接入点后，对话内容会发往该服务商'}
          </div>
        </div>
      </div>
    </div>
  );
}
