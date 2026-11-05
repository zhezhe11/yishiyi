'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { buildDailyReport, daysBackAvailable } from '@/lib/analysis/daily-report';
import { DOMAIN_META } from '@/lib/local/presentation';
import type { Domain } from '@/lib/domain/types';
import type { RecordRow } from '@/lib/db/records';

/**
 * 日报 —— 首页顶部的一天切片。
 *
 * 数字全部由程序算（§D6），这里只负责摆出来。
 * 可以往前翻，但翻不过有记录的第一天 —— 再往前就是空白，翻了也没话说。
 */
export function DailyReportCard({ records }: { records: RecordRow[] }) {
  const { open } = useRecordDetail();
  const [offset, setOffset] = useState(0);

  const report = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - offset);
    return buildDailyReport(records, d);
  }, [records, offset]);

  // 再往前就没有记录了 —— 翻到头就停
  const oldest = useMemo(() => daysBackAvailable(records), [records]);

  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][report.date.getDay()];

  return (
    <div className="card pad" style={{ padding: '16px 20px' }}>
      <div className="card-h" style={{ marginBottom: 12 }}>
        <h3>日报</h3>
        <span className="sub">
          {report.date.getFullYear()}.{String(report.date.getMonth() + 1).padStart(2, '0')}.{String(
            report.date.getDate(),
          ).padStart(2, '0')}{' '}
          {weekday}
        </span>
        <div className="right" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="chip"
            style={{ height: 22, fontSize: 11 }}
            onClick={() => setOffset((o) => Math.min(oldest, o + 1))}
            disabled={offset >= oldest}
            aria-label="前一天"
          >
            ←
          </button>
          <button
            className="chip"
            style={{ height: 22, fontSize: 11 }}
            onClick={() => setOffset((o) => Math.max(0, o - 1))}
            disabled={offset === 0}
            aria-label="后一天"
          >
            →
          </button>
          <button
            className={`chip${offset === 0 ? ' on' : ''}`}
            style={{ height: 22, fontSize: 11 }}
            onClick={() => setOffset(0)}
            disabled={offset === 0}
          >
            今天
          </button>
        </div>
      </div>

      <p className="daily-headline">{report.headline}</p>

      {(report.state || report.sport || report.body || report.habit) && (
        <div
          className="tiles"
          style={{
            gridTemplateColumns: 'repeat(auto-fit,minmax(168px,1fr))',
            margin: '14px 0 0',
          }}
        >
          {report.state ? (
            <div className="tile">
              <div className="tile-k">状态</div>
              <div className="tile-v" style={{ fontSize: 15, letterSpacing: 0 }}>
                {report.state.mood !== null ? `情绪 ${report.state.mood}` : '—'}
              </div>
              <div className="tile-d dim">
                {[
                  report.state.stress !== null ? `压力 ${report.state.stress}` : null,
                  report.state.energy !== null ? `精力 ${report.state.energy}` : null,
                  report.state.sleepHours !== null ? `睡眠 ${report.state.sleepHours}h` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || `记了 ${report.state.samples} 次`}
              </div>
            </div>
          ) : null}

          {report.sport ? (
            <div className="tile">
              <div className="tile-k">训练</div>
              <div className="tile-v" style={{ fontSize: 15, letterSpacing: 0 }}>
                {Math.round(report.sport.durationMin)} 分钟
              </div>
              <div className="tile-d dim">
                {report.sport.count} 次
                {report.sport.distanceKm > 0 ? ` · ${report.sport.distanceKm} 公里` : ''}
              </div>
            </div>
          ) : null}

          {report.body ? (
            <div className="tile">
              <div className="tile-k">身体</div>
              <div className="tile-v" style={{ fontSize: 15, letterSpacing: 0 }}>
                {report.body.weightKg !== null ? `${report.body.weightKg} kg` : '—'}
              </div>
              <div className="tile-d dim">当天最后一次称重</div>
            </div>
          ) : null}

          {report.habit ? (
            <div className="tile">
              <div className="tile-k">目标习惯</div>
              <div className="tile-v" style={{ fontSize: 15, letterSpacing: 0 }}>
                {report.habit.count} 次
              </div>
              <div className="tile-d dim">当天打卡</div>
            </div>
          ) : null}
        </div>
      )}

      <div className="acts" style={{ margin: '14px -6px 0' }}>
        {report.entries.length === 0 ? (
          <div className="act">
            <i className="act-dot" style={{ background: 'var(--line-2)' }} />
            <div className="act-txt">
              {report.daysAgo === 0
                ? '今天还没有记录。点右上角「新建记录」，今天的日报就完整了。'
                : '这一天没有记录。'}
            </div>
          </div>
        ) : (
          report.entries.map((e) => {
            const meta = DOMAIN_META[e.domain as Domain];
            return (
              <div
                className="act"
                key={e.id}
                onClick={() => open(e.id)}
                style={{ cursor: 'pointer' }}
              >
                <i className="act-dot" style={{ background: meta?.dot ?? 'var(--txt-3)' }} />
                <div className="act-txt">
                  <b>{e.title}</b>
                  {e.note ? ` · ${truncate(e.note, 38)}` : ''}
                </div>
                <span className="act-tag">{meta?.short ?? e.domain}</span>
                <span className="act-time">{clock(e.at)}</span>
              </div>
            );
          })
        )}
      </div>

      {report.vsLastWeek ? (
        <div className="daily-foot">
          <Icon name="scale" strokeWidth={1.7} />
          上周同一天记了 {report.vsLastWeek.entries} 条
          {report.vsLastWeek.durationMin > 0
            ? `，训练 ${Math.round(report.vsLastWeek.durationMin)} 分钟`
            : ''}
          {report.vsLastWeek.sleepHours !== null
            ? `，睡眠 ${report.vsLastWeek.sleepHours} 小时`
            : ''}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function clock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
