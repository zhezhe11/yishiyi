'use client';

import { useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { isSpeechSupported, startRecognition, type Recognizer } from '@/lib/local/speech';
import { TERMS } from '@/lib/terms';
import type { AiContext } from '@/lib/local/ai';
import type { ScopedContext } from '@/lib/local/scoped-context';
import type { InputMode } from '@/lib/ai/respond';
import type { ConvStatus } from './useAiConversation';

export function AiComposer({
  ai,
  draft,
  onDraft,
  mode,
  onMode,
  busy,
  status,
  scope,
  onSend,
  onCancel,
}: {
  ai: AiContext;
  draft: string;
  onDraft: (v: string) => void;
  mode: InputMode;
  onMode: (m: InputMode) => void;
  busy: boolean;
  status: ConvStatus;
  scope: ScopedContext | null;
  onSend: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [listening, setListening] = useState(false);
  const recRef = useRef<Recognizer | null>(null);

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    if (!isSpeechSupported()) {
      toast.show('这个浏览器不支持语音输入 —— Chrome 或 Edge 可以用');
      return;
    }
    const rec = startRecognition({
      base: draft.trim() ? `${draft.replace(/\s+$/, '')} ` : '',
      onText: onDraft,
      onError: (m) => {
        toast.show(m);
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    if (!rec) return;
    recRef.current = rec;
    setListening(true);
  }

  return (
    <div className="ai-compose">
      <div className="ai-composer">
        <textarea
          className="ai-input"
          rows={2}
          maxLength={500}
          placeholder={
            ai.ready
              ? mode === 'record'
                ? '说一件事，比如「今天练了肩，读了《原则》」…'
                : mode === 'chat'
                  ? '问一个问题，比如「这个月我练了几次」…'
                  : '说一件事记下来，或者问一个问题…'
              : '配置接入点后才能用'
          }
          value={draft}
          disabled={!ai.ready}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) onSend();
            }
          }}
        />
        <div className="ai-tools">
          <span className="ai-mode" role="group" aria-label="处理方式">
            {(['auto', 'record', 'chat'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={mode === m ? 'on' : ''}
                onClick={() => onMode(m)}
                title={m === 'auto' ? '按内容自己判断' : m === 'record' ? '总是拆成记录' : '总是当提问回答'}
              >
                {m === 'auto' ? '自动' : m === 'record' ? '记录' : '提问'}
              </button>
            ))}
          </span>

          <button
            type="button"
            className={`ai-mic${listening ? ' on' : ''}`}
            onClick={toggleVoice}
            disabled={!ai.ready}
            aria-label={listening ? '停止语音输入' : '语音输入'}
            title={listening ? '点击停止' : '点一下开始说，再点一下停 —— 普通话'}
          >
            <Icon name="mic" size={13} strokeWidth={1.9} />
            {listening ? '听…' : '说'}
          </button>

          <button
            className="ai-tool"
            type="button"
            onClick={() => toast.show('选具体的数据范围还没接上 —— 现在是按域各取最近 12 条')}
          >
            <Icon name="clip" strokeWidth={1.8} />
            引用数据
          </button>

          <span className="ai-count">{draft.length} / 500</span>

          {busy ? (
            <button className="ai-tool" type="button" onClick={onCancel} aria-label="取消本次请求">
              取消
            </button>
          ) : (
            <button
              className="ai-send"
              type="button"
              onClick={onSend}
              disabled={!draft.trim() || !ai.ready}
              aria-label="发送"
            >
              <Icon name="send" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

      <div className="ai-note">
        <Icon name="lock" strokeWidth={1.9} />
        {ai.ready
          ? status === 'cancelled'
            ? '已取消，可以重新发送'
            : '只发送你勾选的数据 · 请确认该服务商的留存与训练政策'
          : '配置接入点后，对话内容会发往该服务商'}
      </div>

      {scope && ai.ready ? (
        <div className="ai-scope">
          <span className="k">按「{TERMS.trust[ai.tier]}」发送</span>
          <span>
            发出 {scope.included} 条
            {scope.counts.numbers > 0 ? `（其中 ${scope.counts.numbers} 条只发了数值）` : ''}
          </span>
          {scope.withheld > 0 ? <span>私密/他人姓名 {scope.withheld} 条未发</span> : null}
          {scope.aggregated > 0 ? <span>{scope.aggregated} 条改用聚合统计</span> : null}
        </div>
      ) : null}
    </div>
  );
}
