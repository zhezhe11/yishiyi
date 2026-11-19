'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useAi } from '@/components/compare/CompareContext';
import { ask, modelFor } from '@/lib/local/ai';
import { buildScopedContext, type ScopedContext } from '@/lib/local/scoped-context';
import { usePrefs } from '@/lib/local/prefs';
import { appendAudit } from '@/lib/db/audit';
import { TERMS } from '@/lib/terms';
import { useStore } from '@/lib/local/store';
import { addPlannedTodos } from '@/lib/local/planned-todos';
import { useAsyncData } from '@/lib/local/use-async';
import { relativeTime } from '@/lib/local/derive';
import { capture } from '@/lib/capture/pipeline';
import { resolveIntent } from '@/lib/local/intent';
import { isSpeechSupported, startRecognition, type Recognizer } from '@/lib/local/speech';
import { softDeleteRecord } from '@/lib/db/records';
import { kindLabel } from '@/lib/domain/kind-labels';
import { DOMAIN_META } from '@/lib/local/presentation';
import type { Domain } from '@/lib/domain/types';
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  saveMessages,
  titleFrom,
  type ChatMessage,
  type ChatRecordRef,
} from '@/lib/db/ai-sessions';

/** 输入框的处理方式：自动判断 / 强制记成记录 / 强制当提问 */
type InputMode = 'auto' | 'record' | 'chat';

const SUGGESTIONS: Array<{ text: string; mode: 'record' | 'chat' }> = [
  { text: '今天练了肩，读了《原则》，学了 agent 技能', mode: 'record' },
  { text: '早上体重 70.4kg，跑了 5 公里用了 32 分钟', mode: 'record' },
  { text: '我去过哪些城市？', mode: 'chat' },
  { text: '我的睡眠和训练量有关系吗？', mode: 'chat' },
];

/** 等待越久越可能是推理模型在慢慢算，把这件事说出来，比一直转圈让人安心 */
const THINKING_HINTS = [
  '正在读你的记录…',
  '正在梳理…',
  '正在组织回答…',
  '推理模型会慢一些，还在算…',
];

function ThinkingBubble() {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const hint = THINKING_HINTS[Math.min(Math.floor(elapsed / 4), THINKING_HINTS.length - 1)];

  return (
    <div className="ai-msg">
      <div className="ai-av thinking">AI</div>
      <div className="ai-text">
        <div className="ai-thinking">
          <span className="ai-typing">
            <i />
            <i />
            <i />
          </span>
          <span key={hint} className="ai-think-hint">
            {hint}
          </span>
          {elapsed >= 3 ? <span className="ai-think-time">{elapsed}s</span> : null}
        </div>
      </div>
    </div>
  );
}

export default function AiView() {
  const { records, status, db, userId, refresh } = useStore();
  const ai = useAi();
  const toast = useToast();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [withData, setWithData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [scope, setScope] = useState<ScopedContext | null>(null);
  const [mode, setMode] = useState<InputMode>('auto');
  const [listening, setListening] = useState(false);
  const recRef = useRef<Recognizer | null>(null);
  const [prefs] = usePrefs();

  // 外部带着原文跳进来时，直接填进输入框
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('text');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
    if (q) setDraft(q);
  }, []);

  const { data: sessions, reload: reloadSessions } = useAsyncData(
    `ai-sessions:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return [];
      return listSessions(db, userId);
    },
  );

  const { data: loaded } = useAsyncData(`ai-session:${activeId ?? ''}`, async () => {
    if (!db || !userId || !activeId) return null;
    return getSession(db, { userId, id: activeId });
  });

  const threadRef = useRef<HTMLDivElement | null>(null);

  // 新消息和思考气泡都贴在底部，滚过去才看得见
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  // 切会话时把消息灌进来
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 从本地库读回会话内容
    setMessages(loaded?.messages ?? []);
  }, [loaded]);

  const ready = status === 'ready';
  const list = sessions ?? [];
  const canSend = draft.trim().length > 0 && !busy;

  async function persist(next: ChatMessage[], sessionId: string) {
    if (!db || !userId) return;
    await saveMessages(db, {
      userId,
      id: sessionId,
      messages: next,
      title: titleFrom(next),
    });
    await reloadSessions();
  }

  /** 把一段话拆成记录。返回 true 表示已经处理完（成功，或已给出原因） */
  /* eslint-disable react-hooks/purity -- 这里的时间戳都在用户发送事件里生成 */
  async function runRecord(
    q: string,
    withUser: ChatMessage[],
    sessionId: string,
  ): Promise<boolean> {
    if (!db || !userId) return true;

    const fail = async (text: string) => {
      const next: ChatMessage[] = [...withUser, { role: 'ai', text, error: true, at: Date.now() }];
      setMessages(next);
      await persist(next, sessionId);
    };

    if (!ai.ready || !ai.provider) {
      await fail(ai.error ?? '还没有配置接入点 —— 在「设置 › AI 连接」里加一个');
      return true;
    }
    const model = modelFor(ai, 'parse');
    if (!model) {
      await fail('这个接入点没填解析模型 —— 在「设置 › AI 连接」里点「从上游获取」');
      return true;
    }

    const res = await capture({
      db,
      userId,
      text: q,
      provider: ai.provider,
      providerTier: ai.tier,
      model,
      deviceId: 'local',
      thirdPartyNamePolicy: prefs.thirdPartyNamePolicy,
      aggregatePsychState: prefs.aggregatePsychState,
    });

    // 模型判定这不是一件事 —— 交给下面的对话流程，不用用户自己再切一次
    if (res.status === 'not_a_record') return false;

    if (res.status === 'planned') {
      const planned = await addPlannedTodos(db, { userId, plans: res.plans });
      const next: ChatMessage[] = [
        ...withUser,
        {
          role: 'ai',
          text: planned.length > 0
            ? `已把 ${planned.length} 件未来要做的事加入待办：${planned.map((t) => t.title).join('、')}`
            : '这些事项已经在待办里了。',
          at: Date.now(),
        },
      ];
      setMessages(next);
      await persist(next, sessionId);
      return true;
    }

    if (res.status === 'stored') {
      const planned = await addPlannedTodos(db, { userId, plans: res.plans });
      const refs: ChatRecordRef[] = res.records.map((r) => ({
        id: r.id,
        title: r.title,
        domain: r.domain,
        kind: r.kind,
      }));
      const next: ChatMessage[] = [
        ...withUser,
        {
          role: 'record',
          text: planned.length > 0
            ? `记下 ${refs.length} 条，另加入 ${planned.length} 件待办`
            : `记下 ${refs.length} 条`,
          records: refs,
          at: Date.now(),
        },
      ];
      setMessages(next);
      await persist(next, sessionId);
      await refresh();
      return true;
    }

    if (res.status === 'needs_trusted_provider') {
      await fail(
        '这个接入点的信任等级是「' +
          (ai.tier === 'semi' ? '不确定' : '完全不信') +
          '」，只允许发数值，不能用自然语言记录。想用的话去设置里改成「我信这个服务商」。',
      );
      return true;
    }

    await fail(res.error.message);
    return true;
  }
  /* eslint-enable react-hooks/purity */

  async function undoRecord(id: string) {
    if (!db || !userId) return;
    await softDeleteRecord(db, { userId, id });
    setMessages((prev) =>
      prev.map((m) =>
        m.role === 'record'
          ? { ...m, records: (m.records ?? []).filter((r) => r.id !== id) }
          : m,
      ),
    );
    await refresh();
    toast.show('已撤销');
  }

  async function send(text?: string, force?: InputMode) {
    const q = (text ?? draft).trim();
    if (!q || busy || !db || !userId) return;

    // 发出去就停麦，免得边发边改
    if (listening) recRef.current?.stop();

    setBusy(true);
    setDraft('');

    try {
      // 没有会话就先建一个
      let sessionId = activeId;
      if (!sessionId) {
        const created = await createSession(db, { userId });
        sessionId = created.id;
        setActiveId(sessionId);
      }

      const withUser: ChatMessage[] = [
        ...messages,
        // eslint-disable-next-line react-hooks/purity -- 发送事件里生成时间
        { role: 'user', text: q, at: Date.now() },
      ];
      setMessages(withUser);
      await persist(withUser, sessionId);

      // 一句话进来，先判断它更像记录还是提问
      const intent = resolveIntent(q, force ?? mode);

      if (intent === 'record') {
        const handled = await runRecord(q, withUser, sessionId);
        if (handled) return;
      }

      // 按信任等级裁剪：等级不够就只发数值，私密与含他人姓名的整条不发
      const scope = withData
        ? buildScopedContext({
            records,
            tier: ai.tier,
            providerId: ai.provider?.config.id ?? 'local',
            thirdPartyNamePolicy: prefs.thirdPartyNamePolicy,
            aggregatePsychState: prefs.aggregatePsychState,
          })
        : null;
      setScope(scope);

      const context = scope
        ? `\n\n以下是用户的数据（只读，用于回答问题）：\n${scope.text}`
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
        maxTokens: 4096,
      });

      // 审计：这次调用发出去多少、按什么档位（§27.2）
      await appendAudit(db, {
        userId,
        purpose: 'analyze',
        providerId: ai.provider?.config.id ?? null,
        providerName: ai.providerName || '未命名接入点',
        providerTier: ai.tier,
        mode: scope ? scope.mode : 'none',
        recordCount: scope?.included ?? 0,
        payloadBytes: scope ? new TextEncoder().encode(scope.text).length : undefined,
        inputTokens: res.ok ? res.usage?.inputTokens ?? null : null,
        outputTokens: res.ok ? res.usage?.outputTokens ?? null : null,
        latencyMs: res.latencyMs,
        degradeLevel: 'tool',
        maskedCounts: scope?.maskedCounts ?? undefined,
      }).catch(() => undefined);

      // eslint-disable-next-line react-hooks/purity -- 发送事件里生成时间
      const at = Date.now();
      const answer: ChatMessage = res.ok
        ? { role: 'ai', text: res.text, at }
        : { role: 'ai', text: res.error, error: true, at };

      const next = [...withUser, answer];
      setMessages(next);
      await persist(next, sessionId);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '发送失败');
    } finally {
      setBusy(false);
    }
  }

  // 不立刻建行 —— 发第一条消息时 send() 才落库，避免点几下就堆一堆空会话
  function newChat() {
    setActiveId(null);
    setMessages([]);
    setConfirming(null);
  }

  /** 语音输入：识别结果直接追加进输入框，说错了删掉就是 */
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
      onText: setDraft,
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

  // 离开页面时别让麦克风继续开着
  useEffect(
    () => () => {
      recRef.current?.stop();
    },
    [],
  );

  async function remove(id: string) {
    if (!db || !userId) return;
    await deleteSession(db, { userId, id });
    if (activeId === id) {
      setActiveId(null);
      setMessages([]);
    }
    setConfirming(null);
    await reloadSessions();
    toast.show('会话已删除');
  }

  const activeTitle = list.find((s) => s.id === activeId)?.title ?? '新对话';

  return (
    <>
      <div
        style={{
          display: 'flex',
          gap: 12,
          height: 'calc(100vh - 300px)',
          minHeight: 460,
        }}
      >
      {/* 会话列表 */}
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
          <button
            className="btn btn-sm btn-primary"
            style={{ width: '100%' }}
            onClick={newChat}
            disabled={!ready}
          >
            <Icon name="plus" strokeWidth={2} />
            新对话
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '6px 6px' }}>
          {list.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--txt-3)', padding: '10px 8px', lineHeight: 1.6 }}>
              还没有会话。发第一条消息就会自动建一个。
            </p>
          ) : (
            list.map((s) => (
              <div
                key={s.id}
                onClick={() => {
                  setActiveId(s.id);
                  setConfirming(null);
                }}
                style={{
                  padding: '7px 8px',
                  borderRadius: 6,
                  cursor: 'pointer',
                  background: s.id === activeId ? 'rgba(31,111,92,.10)' : 'transparent',
                  borderLeft:
                    s.id === activeId ? '2px solid var(--blue)' : '2px solid transparent',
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
                        void remove(s.id);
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

        <div
          style={{
            padding: '8px 10px',
            borderTop: '1px solid var(--line)',
            fontSize: 11,
            color: 'var(--txt-3)',
          }}
        >
          共 {list.length} 个会话
        </div>
      </aside>

      {/* 对话区 */}
      <div
        className="card"
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <div
          className="card-h"
          style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)' }}
        >
          <h3 style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeTitle}
          </h3>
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

        <div className="ai-thread" ref={threadRef} style={{ flex: 1, minHeight: 0 }}>
          <div className="ai-thread-inner">
            {messages.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty-mark">
                  <Icon name="sparkle" size={22} />
                </div>
                <h4 style={{ marginTop: 12 }}>
                  {ai.ready ? '说一件，或者问一句' : '还没有连上模型'}
                </h4>
                {ai.ready ? (
                  <>
                    <p style={{ color: 'var(--txt-3)', fontSize: 13, marginTop: 6, maxWidth: 480, marginInline: 'auto' }}>
                      说得像一件事，就拆成几条记录写进对应板块；问一个问题，就用你的数据回答。
                      分不清的时候它会自己判断，你也可以在下面手动切。
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 16, alignItems: 'center' }}>
                      {SUGGESTIONS.map((s) => (
                        <button
                          key={s.text}
                          className="chip"
                          onClick={() => void send(s.text, s.mode)}
                          style={{ height: 26, fontSize: 12 }}
                        >
                          {s.mode === 'record' ? '记 · ' : '问 · '}
                          {s.text}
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
                      <Link href="/settings?tab=providers" className="btn btn-primary">
                        去配置接入点
                      </Link>
                    </div>
                    <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 16 }}>
                      配好之后，记录和提问都在这个框里。
                    </p>
                  </>
                )}
              </div>
            ) : (
              messages.map((m, i) =>
                m.role === 'record' ? (
                  <div className="ai-msg" key={i}>
                    <div className="ai-av done">记</div>
                    <div className="ai-text" style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-records">
                        <div className="ai-records-h">
                          <Icon name="check" size={12} strokeWidth={2} />
                          {m.text} · 已写进对应板块
                        </div>
                        {(m.records ?? []).map((r) => {
                          const meta = DOMAIN_META[r.domain as Domain];
                          return (
                            <div className="ai-record" key={r.id}>
                              <span className="t">{r.title ?? '未命名'}</span>
                              <span className="badge b-gray">
                                {meta?.label ?? r.domain} · {kindLabel(r.kind)}
                              </span>
                              <button
                                className="btn btn-sm"
                                onClick={() => void undoRecord(r.id)}
                              >
                                撤销
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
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
                )
              )
            )}
            {busy ? <ThinkingBubble /> : null}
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
                  ? mode === 'record'
                    ? '说一件事，比如「今天练了肩，读了《原则》」…'
                    : mode === 'chat'
                      ? '问一个问题，比如「这个月我练了几次」…'
                      : '说一件事记下来，或者问一个问题…'
                  : '配置接入点后才能用'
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
              <span className="ai-mode" role="group" aria-label="处理方式">
                {(['auto', 'record', 'chat'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={mode === m ? 'on' : ''}
                    onClick={() => setMode(m)}
                    title={
                      m === 'auto'
                        ? '按内容自己判断'
                        : m === 'record'
                          ? '总是拆成记录'
                          : '总是当提问回答'
                    }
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

          {/* 这一次实际发了多少 —— 用户得看得见等级到底做了什么 */}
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
      </div>
      </div>
    </>
  );
}