'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { respond, type InputMode, type RespondStage } from '@/lib/ai/respond';
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  saveMessages,
  titleFrom,
  type ChatMessage,
  type SessionSummary,
} from '@/lib/db/ai-sessions';
import { softDeleteRecord } from '@/lib/db/records';
import type { DbClient } from '@/lib/db/client';
import type { AgentProgress } from '@/lib/agent/types';
import type { RecordRow } from '@/lib/db/records';
import type { AiContext } from '@/lib/local/ai';
import type { ScopedContext } from '@/lib/local/scoped-context';
import type { Prefs } from '@/lib/local/prefs';
import { applyUndoToMessages, isCurrentRequest } from './conversation-utils';
import { looksLikeResearch } from '@/lib/local/intent';

export type ConvStatus =
  | 'idle'
  | 'creating'
  | 'planning'
  | 'searching'
  | 'verifying'
  | 'parsing'
  | 'answering'
  | 'saving'
  | 'success'
  | 'error'
  | 'cancelled';

interface ActiveRequest {
  id: number;
  sessionId: string;
  ctrl: AbortController;
}

/**
 * 会话与请求状态机。
 *
 * 核心不变式：**只有当前 requestId 且仍属于原会话的结果才能落地**。
 * 旧请求的 resolve / reject / finally 都不能覆盖新会话或关掉新请求的 loading。
 */
export function useAiConversation({
  db,
  userId,
  ai,
  records,
  prefs,
  refresh,
}: {
  db: DbClient | null;
  userId: string | null;
  ai: AiContext;
  records: RecordRow[];
  prefs: Prefs;
  refresh: () => Promise<void>;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [status, setStatus] = useState<ConvStatus>('idle');
  const [scope, setScope] = useState<ScopedContext | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [progress, setProgress] = useState<AgentProgress | null>(null);

  const reqRef = useRef<ActiveRequest | null>(null);
  const counterRef = useRef(0);
  const messagesRef = useRef<ChatMessage[]>([]);
  const activeIdRef = useRef<string | null>(null);

  const setMsgs = useCallback((next: ChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const busy =
    status === 'creating' ||
    status === 'planning' ||
    status === 'searching' ||
    status === 'verifying' ||
    status === 'parsing' ||
    status === 'answering' ||
    status === 'saving';

  /* ---------- 会话列表 ---------- */

  const reloadSessions = useCallback(async () => {
    if (!db || !userId) return;
    setSessions(await listSessions(db, userId));
  }, [db, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 从 IndexedDB 读会话列表，setState 在 await 之后
    void reloadSessions();
  }, [reloadSessions]);

  /* ---------- 加载当前会话（带 activeId 防竞态） ---------- */

  useEffect(() => {
    activeIdRef.current = activeId;
    if (!activeId || !db || !userId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 切到「新对话」时清空消息区
      setMsgs([]);
      return;
    }
    let alive = true;
    void getSession(db, { userId, id: activeId }).then((row) => {
      if (alive && activeIdRef.current === activeId) setMsgs(row?.messages ?? []);
    });
    return () => {
      alive = false;
    };
  }, [activeId, db, userId, setMsgs]);

  /* ---------- 取消 ---------- */

  const cancel = useCallback(() => {
    const req = reqRef.current;
    if (!req) return;
    req.ctrl.abort();
    reqRef.current = null;
    setStatus('cancelled');
    setProgress(null);
  }, []);

  // 离开页面时取消
  useEffect(() => () => reqRef.current?.ctrl.abort(), []);

  /* ---------- 发送 ---------- */

  const send = useCallback(
    async (text: string, mode: InputMode, withData: boolean) => {
      const q = text.trim();
      if (!q || !db || !userId || busy) return;

      // 取消上一个请求
      reqRef.current?.ctrl.abort();

      const id = ++counterRef.current;
      const ctrl = new AbortController();
      setStatus('creating');
      setProgress(null);

      try {
        let sessionId = activeIdRef.current;
        if (!sessionId) {
          const created = await createSession(db, { userId });
          sessionId = created.id;
          activeIdRef.current = sessionId;
          setActiveId(sessionId);
        }
        reqRef.current = { id, sessionId, ctrl };

        const withUser: ChatMessage[] = [
          ...messagesRef.current,
          { role: 'user', text: q, at: Date.now() },
        ];
        setMsgs(withUser);
        await saveMessages(db, { userId, id: sessionId, messages: withUser, title: titleFrom(withUser) });
        await reloadSessions();

        const stage = resolveIntentStage(q, mode);
        setStatus(stage);

        const result = await respond({
          db,
          userId,
          ai,
          records,
          text: q,
          mode,
          withData,
          history: withUser.slice(0, -1),
          prefs,
          signal: ctrl.signal,
          onStage: (s: RespondStage) => {
            if (reqRef.current?.id === id) setStatus(s);
          },
          onProgress: (p) => {
            if (reqRef.current?.id !== id) return;
            setProgress(p);
            setStatus(p.stage);
          },
        });

        // 过期检查：请求被取消了，或用户已经切到别的会话
        if (!isCurrentRequest(reqRef.current, id, activeIdRef.current, sessionId)) return;

        setStatus('saving');
        const final = [...withUser, result.message];
        setMsgs(final);
        setScope(result.scope ?? null);
        await saveMessages(db, { userId, id: sessionId, messages: final, title: titleFrom(final) });
        await reloadSessions();
        if (result.refreshRecords) await refresh();

        if (reqRef.current?.id === id) setStatus('success');
        setProgress(null);
      } catch (err) {
        if (reqRef.current?.id === id) {
          setStatus('error');
          // 把错误也写进会话，用户刷新后仍看得到原因
          const errMsg: ChatMessage = {
            role: 'ai',
            text: err instanceof Error ? err.message : '发送失败，请重试',
            error: true,
            at: Date.now(),
          };
          const withErr = [...messagesRef.current, errMsg];
          setMsgs(withErr);
          await saveMessages(db, { userId, id: activeIdRef.current ?? '', messages: withErr }).catch(() => undefined);
        }
      } finally {
        if (reqRef.current?.id === id) reqRef.current = null;
        setProgress(null);
      }
    },
    [db, userId, ai, records, prefs, busy, refresh, reloadSessions, setMsgs],
  );

  /* ---------- 新建 / 切换 / 删除会话 ---------- */

  const newChat = useCallback(() => {
    cancel();
    activeIdRef.current = null;
    setActiveId(null);
    setMsgs([]);
    setScope(null);
    setStatus('idle');
  }, [cancel, setMsgs]);

  const selectSession = useCallback(
    (id: string) => {
      if (id === activeIdRef.current) return;
      cancel();
      activeIdRef.current = id;
      setActiveId(id);
      setScope(null);
      setStatus('idle');
    },
    [cancel],
  );

  const removeSession = useCallback(
    async (id: string) => {
      if (!db || !userId) return;
      if (activeIdRef.current === id) newChat();
      await deleteSession(db, { userId, id });
      await reloadSessions();
    },
    [db, userId, newChat, reloadSessions],
  );

  /* ---------- 撤销记录 ---------- */

  const undoRecord = useCallback(
    async (recordId: string) => {
      if (!db || !userId || !activeIdRef.current || undoing) return;
      setUndoing(recordId);
      const snapshot = messagesRef.current;
      try {
        await softDeleteRecord(db, { userId, id: recordId });
        const next = applyUndoToMessages(snapshot, recordId);
        setMsgs(next);
        await saveMessages(db, {
          userId,
          id: activeIdRef.current,
          messages: next,
          title: titleFrom(next),
        });
        await refresh();
      } catch {
        // 失败回滚界面，数据库未变
        setMsgs(snapshot);
        throw new Error('撤销失败，请重试');
      } finally {
        setUndoing(null);
      }
    },
    [db, userId, undoing, refresh, setMsgs],
  );

  return {
    activeId,
    messages,
    sessions,
    status,
    progress,
    scope,
    busy,
    undoing,
    send,
    cancel,
    newChat,
    selectSession,
    removeSession,
    undoRecord,
  };
}

/* ------------------------------------------------------------------ */

function resolveIntentStage(text: string, mode: InputMode): ConvStatus {
  if (mode === 'research') return 'planning';
  if (mode === 'chat') return 'answering';
  if (mode === 'record') return 'parsing';
  if (looksLikeResearch(text)) return 'planning';
  return /[?？]|吗[？?]?\s*$|什么|多少|哪些|怎么|为什么|如何|有没有/.test(text)
    ? 'answering'
    : 'parsing';
}
