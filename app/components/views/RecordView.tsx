'use client';

import { useEffect, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useAi } from '@/components/compare/CompareContext';
import { useStore } from '@/lib/local/store';
import { capture, type StoredRecordSummary } from '@/lib/capture/pipeline';
import { modelFor } from '@/lib/local/ai';
import { kindLabel } from '@/lib/domain/kind-labels';
import { DOMAIN_META } from '@/lib/local/presentation';
import { softDeleteRecord } from '@/lib/db/records';
import type { Domain } from '@/lib/domain/types';

/**
 * 智能记录 —— 说一段话，自动拆成几条记录。
 *
 * 「今天练了肩，读了《原则》，学了 agent 技能」→ 运动 / 阅读 / 学习 三条。
 * 走的是 capture 流水线：脱敏 → 模型解析 → 敏感度判定 → 落库 → 审计，
 * 所以这里不需要再操心隐私，它已经在流水线里了。
 */

const EXAMPLES = [
  '今天练了肩，读了《原则》，学了 agent 技能',
  '早上体重 70.4kg，跑了 5 公里用了 32 分钟',
  '读完《人类简史》，打了 5 星',
  '搬到了杭州，开始独立接项目',
];

export default function RecordView() {
  const { db, userId, status, refresh } = useStore();
  const ai = useAi();
  const toast = useToast();

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [written, setWritten] = useState<StoredRecordSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // 从待确认队列跳过来时带着原文
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('text');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载时读一次 URL
    if (q) setText(q);
  }, []);

  async function run() {
    if (!text.trim() || busy) return;

    if (!ai.ready || !ai.provider) {
      setProblem(ai.error ?? '还没有配置接入点 —— 在「设置 › AI 连接」里加一个');
      return;
    }
    const model = modelFor(ai, 'parse');
    if (!model) {
      setProblem('这个接入点没填解析模型 —— 在「设置 › AI 连接」里点「从上游获取」');
      return;
    }
    if (!db || !userId) return;

    setBusy(true);
    setProblem(null);
    setWritten(null);

    try {
      const res = await capture({
        db,
        userId,
        text: text.trim(),
        provider: ai.provider,
        providerTier: ai.tier,
        model,
        deviceId: 'local',
      });

      if (res.status === 'stored') {
        setWritten(res.records);
        setText('');
        // capture 直接写库，不经过 store.add —— 必须手动刷新
        await refresh();
      } else if (res.status === 'queued') {
        setProblem('这句没能拆成结构化记录，已经放进「待确认」。');
      } else if (res.status === 'needs_trusted_provider') {
        setProblem(
          '这个接入点的信任等级是「' +
            (ai.tier === 'semi' ? '不确定' : '完全不信') +
            '」，只允许发数值，不能用自然语言记录。想用的话去设置里改成「我信这个服务商」。',
        );
      } else if (res.status === 'not_a_record') {
        setProblem('这段话看起来不是在记一件事 —— 要提问的话切到「对话」。');
      } else {
        setProblem(res.error.message);
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : '记录失败');
    } finally {
      setBusy(false);
    }
  }

  async function undo(record: StoredRecordSummary) {
    if (!db || !userId) return;
    await softDeleteRecord(db, { userId, id: record.id });
    setWritten((list) => (list ?? []).filter((r) => r.id !== record.id));
    await refresh();
    toast.show('已撤销');
  }

  if (status !== 'ready') {
    return (
      <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        正在打开数据库…
      </div>
    );
  }

  return (
    <div className="cols-2" style={{ gridTemplateColumns: '1.15fr 1fr', alignItems: 'start' }}>
      <div className="card pad">
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>说一段话</h3>
          <span className="sub">SMART RECORD</span>
          <div className="right">
            {ai.ready ? (
              <span className="badge b-green">{ai.providerName}</span>
            ) : (
              <span className="badge b-amber">未配置接入点</span>
            )}
          </div>
        </div>

        <textarea
          className="input"
          rows={6}
          style={{ width: '100%', resize: 'vertical' }}
          placeholder="像平时说话一样：今天练了肩，读了《原则》，学了 agent 技能…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void run();
            }
          }}
          disabled={busy}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>
            一句话里可以有好几件事，会自动拆开
          </span>
          <button
            className="btn btn-primary"
            style={{ marginLeft: 'auto' }}
            onClick={() => void run()}
            disabled={busy || !text.trim()}
          >
            <Icon name="sparkle" strokeWidth={1.9} />
            {busy ? '拆解中…' : '记下来'}
          </button>
        </div>

        <div style={{ marginTop: 14 }}>
          <div className="field-l" style={{ marginBottom: 8 }}>
            试试这些
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
            {EXAMPLES.map((s) => (
              <button
                key={s}
                className="chip"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => setText(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="card pad">
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>会记成什么</h3>
          <span className="sub">PARSED</span>
          {written ? (
            <div className="right">
              <span className="badge b-green">{written.length} 条</span>
            </div>
          ) : null}
        </div>

        {problem ? (
          <div className="digest-note err" style={{ marginBottom: 10 }}>
            <Icon name="clock" strokeWidth={1.9} />
            {problem}
          </div>
        ) : null}

        {!written && !problem ? (
          <p style={{ fontSize: 12.5, color: 'var(--txt-3)', lineHeight: 1.9 }}>
            「今天练了肩，读了《原则》，学了 agent 技能」这样一句话，会被拆成三条：
            一条训练、一条阅读、一条学习，各自进对应的板块 —— 之后就能在时间线、
            图表和相关性分析里看到它们。
            <br />
            <br />
            拆解过程会先脱敏、再判敏感度，按你在设置里给这个接入点的信任等级决定能发多少。
          </p>
        ) : null}

        {written ? (
          <>
            <div className="acts" style={{ margin: '0 -6px' }}>
              {written.map((r) => {
                const meta = DOMAIN_META[r.domain as Domain];
                return (
                  <div className="rec" key={r.id}>
                    <div className="rec-body">
                      <div className="rec-title">
                        {r.title ?? '未命名'}
                        <span className="badge b-gray">
                          {meta?.label ?? r.domain} · {kindLabel(r.kind)}
                        </span>
                      </div>
                      <div className="rec-meta">
                        <span>
                          敏感度 {r.level} · {r.sendMode === 'none' ? '不外发' : '可外发'}
                        </span>
                      </div>
                    </div>
                    <div className="rec-act">
                      <button className="btn btn-sm" onClick={() => void undo(r)}>
                        撤销
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 10 }}>
              已经写进对应的板块了。点任意一条能在「全部记录」里找到并修改。
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
