'use client';

import { useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { isModelReady, isSilent, transcribe } from '@/lib/speech/offline';
import { startRecording, type Recorder } from '@/lib/speech/recorder';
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
  /**
   * 语音走设备本地：录音 → 本地 Whisper 转写。
   * 不依赖浏览器厂商的在线服务，音频也不出设备。
   */
  const [phase, setPhase] = useState<'idle' | 'recording' | 'loading' | 'transcribing'>('idle');
  const [percent, setPercent] = useState<number | null>(null);
  const recRef = useRef<Recorder | null>(null);
  const listening = phase === 'recording';

  async function toggleVoice() {
    if (phase === 'recording') {
      await finishRecording();
      return;
    }
    if (phase !== 'idle') return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.show('这个浏览器没有录音接口 —— 可以先用键盘的语音键');
      return;
    }
    try {
      const rec = await startRecording();
      recRef.current = rec;
      setPhase('recording');
    } catch {
      toast.show('麦克风打不开 —— 检查浏览器是否允许了麦克风权限');
    }
  }

  async function finishRecording() {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    setPhase(isModelReady() ? 'transcribing' : 'loading');
    setPercent(null);

    try {
      const pcm = await rec.stop();
      if (isSilent(pcm)) {
        toast.show('没听到声音 —— 看看麦克风有没有静音，再说一次');
        return;
      }
      const text = await transcribe(pcm, (p) => {
        if (p.phase === 'download') {
          setPercent(p.percent);
          setPhase('loading');
        } else {
          setPhase('transcribing');
        }
      });

      if (!text) {
        toast.show('没听清 —— 再说一次，或靠近一点');
        return;
      }
      const base = draft.trim() ? `${draft.replace(/\s+$/, '')} ` : '';
      onDraft(base + text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      toast.show(
        /fetch|network|load/i.test(msg)
          ? '语音模型下载失败 —— 镜像站这会儿不通，过一会儿再点「说」重试'
          : `转写失败：${msg || '模型可能没下载完整，再试一次'}`,
      );
    } finally {
      setPhase('idle');
      setPercent(null);
    }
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
          className={`ai-mic${listening || phase === 'loading' || phase === 'transcribing' ? ' on' : ''}`}
          onClick={toggleVoice}
          disabled={!ai.ready || phase === 'loading' || phase === 'transcribing'}
          aria-label={listening ? '停止录音并转写' : '语音输入'}
          title={
            listening
              ? '再点一下结束并转写'
              : '点一下开始录音，再点一下结束 —— 本机转写，需要麦克风'
          }
        >
          <Icon name="mic" size={13} strokeWidth={1.9} />
          {listening ? '停' : phase === 'loading' ? '下模型…' : phase === 'transcribing' ? '转写…' : '说'}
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
        <Icon name={phase === 'idle' ? 'lock' : 'mic'} strokeWidth={1.9} />
        {phase === 'recording'
          ? '正在录音 —— 再点一下「停」，本机转写成文字'
          : phase === 'loading'
            ? percent !== null
              ? `首次使用，正在下载语音模型 ${percent}%（约 75 MB，一两分钟，只需一次）`
              : '正在准备语音模型…'
            : phase === 'transcribing'
              ? '正在本机转写…'
              : ai.ready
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
