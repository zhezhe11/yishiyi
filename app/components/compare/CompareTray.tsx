'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useAi, useCompare, type CompareItem } from './CompareContext';
import {
  correlateAll,
  describeCorrelation,
  MIN_SAMPLES,
  type PairResult,
} from '@/lib/analysis/correlation';
import { ask } from '@/lib/local/ai';
import { useStore } from '@/lib/local/store';
import { appendAudit } from '@/lib/db/audit';
import { saveCorrelations } from '@/lib/db/correlations';

/**
 * 对比台（§30.4）。
 *
 * 任意图表元素加入对比 → 跑跨域相关性 → 先给数字，再给解读。
 * 数字在本地算（可复现、可验证），解读由模型写。
 */
export function CompareTray() {
  const { items, remove, clear } = useCompare();
  const ai = useAi();
  const { db, userId } = useStore();
  const [result, setResult] = useState<{
    pairs: PairResult[];
    narrative: string;
    narrated: boolean;
  } | null>(null);
  const [running, setRunning] = useState(false);

  if (items.length === 0) return null;

  async function run() {
    if (items.length < 2) return;
    setRunning(true);
    setResult(null);
    try {
      const pairs = correlateAll(
        items.map((i) => ({ label: i.label, series: i.series })),
      );

      if (pairs.length === 0) {
        setResult({
          pairs: [],
          narrative: '这几项之间没有足够重叠的数据，算不出相关性。',
          narrated: false,
        });
        return;
      }

      // 先用模板兜底，再让模型写解读
      const fallback = pairs
        .slice(0, 2)
        .map((p) => describeCorrelation(p))
        .join('\n');

      // 把这次算出的关系存档 —— 否则关掉就没了，图上那条「状态 ↔ 健身」永远只是概念
      if (db && userId) {
        const idByLabel = new Map(items.map((i) => [i.label, i.id]));
        await saveCorrelations(db, {
          userId,
          pairs: pairs.map((p) => ({
            a: idByLabel.get(p.aLabel) ?? p.aLabel,
            b: idByLabel.get(p.bLabel) ?? p.bLabel,
            lagDays: p.lagDays,
            r: p.bestPearson,
            n: p.n,
          })),
        }).catch(() => undefined);
      }

      if (!ai.ready) {
        setResult({ pairs, narrative: fallback, narrated: false });
        return;
      }

      const prompt = [
        '下面是同一个人的两组时间序列的相关性统计结果。',
        '请用两三句话中文解读，指出最值得注意的一条关系。',
        '不要复述数字，不要给建议，只描述观察到的关联。',
        '',
        ...pairs
          .slice(0, 3)
          .map(
            (p) =>
              `- ${p.aLabel} vs ${p.bLabel}：r = ${p.bestPearson.toFixed(2)}，滞后 ${p.lagDays} 天，样本 ${p.n} 天`,
          ),
      ].join('\n');

      const res = await ask(ai, {
        purpose: 'analyze',
        system:
          '你在帮用户解读自己的时间序列数据。只描述观察到的关联，不要臆测因果，不要给建议。',
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 400,
      });

      // 对比台发出去的是算好的统计量（r 值、滞后、样本数），没有记录内容，
      // 所以档位记 aggregate；但调用本身仍要留痕（§27.2）
      if (db && userId) {
        await appendAudit(db, {
          userId,
          purpose: 'analyze',
          providerId: ai.provider?.config.id ?? null,
          providerName: ai.providerName || '未命名接入点',
          providerTier: ai.tier,
          mode: 'aggregate',
          recordCount: 0,
          payloadBytes: new TextEncoder().encode(prompt).length,
          inputTokens: res.ok ? res.usage?.inputTokens ?? null : null,
          outputTokens: res.ok ? res.usage?.outputTokens ?? null : null,
          latencyMs: res.latencyMs,
          degradeLevel: 'tool',
        }).catch(() => undefined);
      }

      setResult({
        pairs,
        narrative: res.ok ? res.text.trim() || fallback : fallback,
        narrated: res.ok,
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div
      className="compare-tray"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 40,
        background: 'rgba(255,253,248,.97)',
        borderTop: '1px solid var(--line-2)',
        boxShadow: '0 -14px 34px -26px rgba(52,44,30,.75)',
        backdropFilter: 'blur(10px)',
        padding: '12px 24px 16px',
      }}
    >
      <div
        style={{
          maxWidth: 1100,
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <b style={{ fontSize: 13 }}>对比台</b>
          <span style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
            选两项以上，看它们之间有没有关系
          </span>
          <button
            className="btn btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={clear}
          >
            清空
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={run}
            disabled={running || items.length < 2}
          >
            {running ? '分析中…' : '运行关联分析'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {items.map((it) => (
            <ItemChip key={it.id} item={it} onRemove={() => remove(it.id)} />
          ))}
        </div>

        {result ? (
          <div
            style={{
              borderTop: '1px solid var(--line)',
              paddingTop: 10,
              fontSize: 12.5,
              lineHeight: 1.75,
            }}
          >
            {result.pairs.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  gap: 18,
                  flexWrap: 'wrap',
                  fontFamily: 'var(--mono)',
                  fontSize: 11.5,
                  color: 'var(--txt-2)',
                  marginBottom: 6,
                }}
              >
                {result.pairs.slice(0, 3).map((p, i) => (
                  <span key={i}>
                    {p.aLabel} ↔ {p.bLabel}　r ={' '}
                    <b
                      style={{
                        color:
                          Math.abs(p.bestPearson) >= 0.35
                            ? 'var(--blue)'
                            : 'var(--txt-3)',
                      }}
                    >
                      {p.bestPearson.toFixed(2)}
                    </b>
                    　滞后 {p.lagDays} 天
                    　样本 {p.n} 天
                  </span>
                ))}
              </div>
            ) : null}
            <div style={{ whiteSpace: 'pre-wrap' }}>{result.narrative}</div>
            {result.pairs.some((p) => p.n < MIN_SAMPLES) ? (
              <div style={{ fontSize: 11, color: 'var(--amber)', marginTop: 6 }}>
                ⚠ 有一组只重叠了 {Math.min(
                  ...result.pairs.map((p) => p.n),
                )}{' '}
                天 —— 这么点样本算出来的相关性不可靠，多记一些再看。
              </div>
            ) : null}
            {!result.narrated && ai.ready === false ? (
              <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
                （以上是规则模板生成的解读。配置接入点后，解读会由模型撰写。）
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ItemChip({
  item,
  onRemove,
}: {
  item: CompareItem;
  onRemove: () => void;
}) {
  return (
    <span
      className="chip"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
      title={item.detail}
    >
      {item.label}
      {item.summary ? (
        <i style={{ color: 'var(--txt-3)', fontSize: 10.5 }}>{item.summary}</i>
      ) : null}
      <button
        onClick={onRemove}
        aria-label={`移除 ${item.label}`}
        style={{ color: 'var(--txt-3)', display: 'inline-flex' }}
      >
        <Icon name="circle" size={9} />
      </button>
    </span>
  );
}
