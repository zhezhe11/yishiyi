'use client';

import { useEffect, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAi } from '@/components/compare/CompareContext';
import { capture } from '@/lib/capture/pipeline';
import { modelFor } from '@/lib/local/ai';
import { analyze, domainLabel, toPayload, type Analysis } from '@/lib/local/analyze';
import { kindLabel } from '@/lib/domain/kind-labels';

const EXAMPLES = [
  '今天跑了 5 公里，用时 32 分钟',
  '昨天深蹲 100kg 3 组，累死了',
  '早上体重 70.4kg',
  '读完《人类简史》，打了 5 星',
  '搬到了杭州，开始独立接项目',
];

export default function AnalyzeView() {
  const { add, status, db, userId, refresh } = useStore();
  const ai = useAi();
  const toast = useToast();

  const [text, setText] = useState('');
  const [result, setResult] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [capturing, setCapturing] = useState(false);

  // 从待确认队列跳过来时带着原文
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('text');
    if (q) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 只在挂载时读一次 URL
      setText(q);
      setResult(analyze(q));
    }
  }, []);

  function run() {
    if (!text.trim()) return;
    setResult(analyze(text));
  }

  /** 走真实模型：脱敏 → 解析 → 落库 → 审计 → 同步日志 */
  async function captureWithModel() {
    if (!ai.ready || !ai.provider) {
      toast.show(ai.error ?? '还没有配置接入点');
      return;
    }
    const model = modelFor(ai, 'parse');
    if (!model) {
      toast.show('这个接入点没填解析模型 —— 在「设置 › AI 连接」里点「从上游获取」');
      return;
    }
    if (!db || !userId) return;

    setCapturing(true);
    try {
      const res = await capture({
        db,
        userId,
        text,
        provider: ai.provider,
        providerTier: ai.tier,
        model,
        deviceId: 'local',
      });

      if (res.status === 'stored') {
        toast.show(`模型解析完成，写入 ${res.records.length} 条记录`);
        setText('');
        setResult(null);
        // capture 直接写库，不经过 store.add —— 必须手动刷新，否则侧栏和时间轴还是旧的
        await refresh();
      } else if (res.status === 'queued') {
        toast.show('模型没能解析出结构，已放进待确认队列');
      } else if (res.status === 'needs_trusted_provider') {
        toast.show('这个接入点只允许发数值，自然语言解析不可用');
      } else {
        toast.show('解析失败');
      }
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '解析失败');
    } finally {
      setCapturing(false);
    }
  }

  async function commit() {
    if (!result || !result.domain || !result.kind) return;
    setBusy(true);
    try {
      await add({
        domain: result.domain,
        kind: result.kind,
        occurredAt: result.when,
        title: titleOf(result),
        payload: toPayload(result),
        note: null,
      });
      toast.show('已写入本地记录');
      setText('');
      setResult(null);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '写入失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="view-tools"><span className="badge b-gray">本地规则 · 不需要 API Key</span></div>

      <div className="cols-2">
        <div className="card pad">
          <div className="card-h">
            <h3>你的叙述</h3>
            <span className="sub">NARRATION</span>
          </div>
          <textarea
            className="input"
            rows={6}
            style={{ width: '100%', resize: 'vertical' }}
            placeholder="像平时说话一样写：今天跑了 5 公里，32 分钟…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="chips" style={{ marginTop: 10 }}>
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                className="chip"
                onClick={() => {
                  setText(ex);
                  setResult(analyze(ex));
                }}
              >
                {ex.length > 14 ? `${ex.slice(0, 14)}…` : ex}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={run}>
              <Icon name="sparkle" strokeWidth={1.8} />
              开始分析
            </button>
            <button
              className="btn"
              onClick={() => {
                setText('');
                setResult(null);
              }}
            >
              清空
            </button>
          </div>
        </div>

        <div className="card pad">
          <div className="card-h">
            <h3>分析流水线</h3>
            <span className="sub">PIPELINE</span>
          </div>
          {!result ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '20px 0' }}>
              写完点「开始分析」，这里会一步步显示它怎么判断的。
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {result.steps.map((s, i) => (
                <div
                  key={s.key}
                  style={{
                    display: 'flex',
                    gap: 10,
                    padding: '9px 0',
                    borderBottom:
                      i === result.steps.length - 1 ? 'none' : '1px solid var(--line)',
                  }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      flex: '0 0 18px',
                      marginTop: 1,
                      background: s.ok ? 'rgba(31,111,92,.12)' : 'rgba(180,72,60,.10)',
                      color: s.ok ? 'var(--blue)' : 'var(--red)',
                      fontSize: 10,
                    }}
                  >
                    {s.ok ? '✓' : '!'}
                  </span>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{s.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 2 }}>
                      {s.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {result ? (
        <div className="card pad" style={{ marginTop: 16 }}>
          <div className="card-h">
            <h3>分析结果</h3>
            <span className="sub">RESULT</span>
            <div className="right">
              {result.domain ? (
                <span className="badge b-blue">{domainLabel(result.domain)}</span>
              ) : (
                <span className="badge b-red">未识别</span>
              )}
              <span className="badge b-gray">
                {Math.round(result.domainConfidence * 100)}% 把握
              </span>
            </div>
          </div>

          <div className="cols-2" style={{ marginTop: 4 }}>
            <div>
              <div className="field-l">抽取到的字段</div>
              {result.fields.length === 0 ? (
                <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>
                  没有识别出具体数值 —— 这条会作为一条只带标题的记录。
                </p>
              ) : (
                <div className="pr-card" style={{ flexWrap: 'wrap' }}>
                  {result.fields.map((f) => (
                    <div className="kv" key={f.path}>
                      {f.label}
                      <b>
                        {String(f.value)}
                        {f.path === 'distanceKm' ? ' km' : ''}
                        {f.path === 'durationMin' ? ' min' : ''}
                        {f.path === 'weightKg' ? ' kg' : ''}
                        {f.path === 'sleepHours' ? ' h' : ''}
                      </b>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="field-l">待确认</div>
              {result.clarifications.length === 0 ? (
                <p style={{ color: 'var(--blue)', fontSize: 13 }}>
                  没有歧义，可以直接写入。
                </p>
              ) : (
                <div className="acts" style={{ margin: 0 }}>
                  {result.clarifications.map((c) => (
                    <div className="act" key={c} style={{ paddingLeft: 0 }}>
                      <i className="act-dot" style={{ background: 'var(--amber)' }} />
                      <div className="act-txt">{c}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginTop: 16,
              paddingTop: 14,
              borderTop: '1px solid var(--line)',
            }}
          >
            <span style={{ fontSize: 12, color: 'var(--txt-3)' }}>
              将写入：{result.domain ? domainLabel(result.domain) : '—'} ›{' '}
              {result.kind ? kindLabel(result.kind) : '—'} · {result.whenLabel}
            </span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button className="btn" onClick={run}>
                重新分析
              </button>
              <button
                className="btn"
                onClick={captureWithModel}
                disabled={capturing || !ai.ready || !text.trim()}
                title={
                  ai.ready
                    ? '让模型解析这段叙述并存库（会先脱敏）'
                    : ai.error ?? '还没有配置接入点'
                }
              >
                {capturing ? '模型解析中…' : '用模型解析并存库'}
              </button>
              <button
                className="btn btn-primary"
                onClick={commit}
                disabled={!result.ready || busy || status !== 'ready'}
              >
                {busy ? '写入中…' : '写入记录'}
              </button>
            </div>
          </div>

          {!result.ready ? (
            <p style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 10 }}>
              这条还不能直接写入 —— {reasonNotReady(result)}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function titleOf(a: Analysis): string {
  const t = a.text.replace(/\s+/g, ' ').trim();
  return t.length > 24 ? `${t.slice(0, 24)}…` : t;
}

function reasonNotReady(a: Analysis): string {
  if (a.intent !== 'record') return '它不是一条「记录」，而是一个问题或计划。';
  if (!a.domain) return '没能判断属于哪个领域。';
  if (!a.kind) return '无法确定落库位置。';
  return '缺少必要信息。';
}