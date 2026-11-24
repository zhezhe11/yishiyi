'use client';

import { useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Segmented } from '@/components/ui/Segmented';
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

  const composerNode = (
    <div className="ai-composer" data-listening={listening || undefined}>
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
                : mode === 'research'
                  ? '问一个需要联网查的问题，比如「最近 AI 编程工具有什么新东西」…'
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
        <Segmented
          className="ai-mode"
          ariaLabel="处理方式"
          value={mode}
          onChange={(v) => onMode(v as InputMode)}
          options={[
            { value: 'auto', label: '自动', title: '按内容自己判断' },
            { value: 'record', label: '记录', title: '总是拆成记录' },
            { value: 'chat', label: '提问', title: '只根据你的数据回答' },
            { value: 'research', label: '研究', title: '联网检索、核验来源后回答' },
          ]}
        />
  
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
  );

  return (
    <div className="ai-compose">
      {composerNode}

      <div className="ai-note">
        <Icon name="lock" strokeWidth={1.9} />
        {ai.ready
          ? status === 'cancelled'
            ? '已取消，可以重新发送'
            : status === 'planning' || status === 'searching' || status === 'verifying'
              ? '正在联网检索 —— 查的是维基百科、Hacker News、B 站等公开平台'
              : mode === 'research'
                ? '研究模式：联网检索后回答，下方会附来源'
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
