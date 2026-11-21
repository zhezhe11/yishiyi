'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { listSessionsWithMessages } from '@/lib/db/ai-sessions';
import {
  buildDailyBrief,
  dayKey,
  daysWithBriefs,
  neighbourDay,
  MODE_LABEL,
  type BriefEntry,
} from '@/lib/digest/daily-brief';

/**
 * 日报 —— 今天联网查过的东西。
 *
 * 不重新采集：内容就是「智能」里 agent 真的检索、核验过的回答，
 * 这里只负责按天归档与回看。
 */
export function DailyBriefView() {
  const { db, userId } = useStore();
  const [picked, setPicked] = useState<string | null>(null);

  const { data } = useAsyncData(`brief:${userId ?? ''}`, async () => {
    if (!db || !userId) return { sessions: [], now: Date.now() };
    const sessions = await listSessionsWithMessages(db, { userId });
    return { sessions, now: Date.now() };
  });

  const days = useMemo(() => (data ? daysWithBriefs(data.sessions) : []), [data]);
  const today = data ? dayKey(data.now) : '';
  const current = picked ?? days[0] ?? today;

  const brief = useMemo(() => {
    if (!data) return null;
    const d = new Date(`${current}T12:00:00`);
    return buildDailyBrief(data.sessions, d);
  }, [data, current]);

  if (!data || !brief) {
    return <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>正在读本地库…</div>;
  }

  const prevDay = neighbourDay(days, current, -1);
  const nextDay = neighbourDay(days, current, 1);

  return (
    <div className="brief">
      <header className="brief-head">
        <div>
          <b className="brief-date">{current}</b>
          <span className="brief-stats">
            {brief.answerCount} 条联网回答 · {brief.sourceCount} 个来源 · {brief.sites.length} 个站点
          </span>
        </div>
        <div className="brief-nav">
          <button
            className="chip"
            disabled={!nextDay}
            onClick={() => nextDay && setPicked(nextDay)}
            aria-label="后一天"
          >
            ‹
          </button>
          <button
            className="chip"
            disabled={!prevDay}
            onClick={() => prevDay && setPicked(prevDay)}
            aria-label="前一天"
          >
            ›
          </button>
          {current !== today && days.includes(today) ? (
            <button className="chip" onClick={() => setPicked(today)}>
              今天
            </button>
          ) : null}
        </div>
      </header>

      {brief.queries.length > 0 ? (
        <div className="brief-queries">
          <span className="k">搜过</span>
          {brief.queries.map((q) => (
            <span key={q} className="q">
              {q}
            </span>
          ))}
        </div>
      ) : null}

      {brief.sites.length > 0 ? (
        <div className="brief-queries">
          <span className="k">来源站</span>
          {brief.sites.slice(0, 10).map((s) => (
            <span key={s.site} className="q">
              {s.site}
              {s.count > 1 ? ` ×${s.count}` : ''}
            </span>
          ))}
        </div>
      ) : null}

      {brief.entries.length === 0 ? (
        <div className="card pad brief-empty">
          <h3>这一天还没有联网查过东西</h3>
          <p>
            去「智能」问一个需要联网的问题（比如「最近 AI 编程工具有什么新东西」），
            回答里的来源会自动汇总到这里。
          </p>
          <Link href="/ai" className="btn btn-primary">
            <Icon name="sparkle" strokeWidth={1.8} />
            去智能提问
          </Link>
        </div>
      ) : (
        <div className="brief-entries">
          {brief.entries.map((e) => (
            <Entry key={`${e.sessionId}-${e.at}`} entry={e} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Entry({ entry }: { entry: BriefEntry }) {
  const long = entry.answer.length > 260;
  const [open, setOpen] = useState(!long);

  return (
    <article className="brief-entry">
      <div className="brief-entry-h">
        <span className={`badge ${modeTone(entry.mode)}`}>{MODE_LABEL[entry.mode]}</span>
        <time>{clock(entry.at)}</time>
        {entry.elapsedMs > 0 ? <span className="dim">{(entry.elapsedMs / 1000).toFixed(1)}s</span> : null}
        <Link className="brief-link" href={`/ai?session=${encodeURIComponent(entry.sessionId)}`}>
          回到对话
          <Icon name="chevronRight" size={11} strokeWidth={2} />
        </Link>
      </div>

      {entry.question ? <h3 className="brief-q">{entry.question}</h3> : null}

      <p className={`brief-a${open ? '' : ' clamp'}`}>{entry.answer}</p>
      {long ? (
        <button className="brief-more" onClick={() => setOpen((v) => !v)}>
          {open ? '收起' : '展开全文'}
        </button>
      ) : null}

      {entry.sources.length > 0 ? (
        <ol className="brief-sources">
          {entry.sources.map((s, i) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer">
                <span className="n">{i + 1}</span>
                <span className="t">{s.title}</span>
                <span className="site">{s.site}</span>
              </a>
              <span className={`badge ${verdictTone(s.verdict)}`}>{s.verdict}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </article>
  );
}

function modeTone(mode: BriefEntry['mode']): string {
  return mode === 'deep' ? 'b-purple' : mode === 'watch' ? 'b-blue' : mode === 'hot' ? 'b-amber' : 'b-gray';
}

function verdictTone(v: string): string {
  if (v === '已证实') return 'b-green';
  if (v === '媒体单源' || v === '单源待证') return 'b-amber';
  if (v === '存疑') return 'b-red';
  return 'b-gray';
}

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
