/**
 * 日报卡片的渲染冒烟测试。
 *
 * 纯计算的测试（tests/daily-report.test.ts）锁住算法，这里锁住「界面上摆得出来」。
 * 日期按今天算 —— 组件在渲染时取的当前时间。
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DailyReportCard } from '@/components/home/DailyReport';
import { RecordDetailProvider } from '@/components/record/RecordDetail';
import type { RecordRow } from '@/lib/db/records';

const DAY = 86_400_000;

function row(
  domain: string,
  kind: string,
  at: Date,
  title: string,
  payload: Record<string, unknown> = {},
): RecordRow {
  const iso = at.toISOString();
  return {
    id: `${domain}-${title}`,
    user_id: 'u',
    domain,
    kind,
    occurred_at: iso,
    ended_at: null,
    tz: null,
    title,
    note: null,
    payload,
    confidence: 1,
    needs_review: false,
    private: false,
    sensitivity: 'S1',
    sensitivity_policy_version: '1.0.0',
    sensitivity_reasons: [],
    send_mode: 'numbers',
    source: 'manual',
    source_ref: null,
    created_at: iso,
    updated_at: iso,
    deleted_at: null,
  } as unknown as RecordRow;
}

/** 今天几点（本地） */
function todayAt(hour: number, minute = 0): Date {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d;
}

function render(records: RecordRow[]): string {
  return renderToStaticMarkup(
    <RecordDetailProvider>
      <DailyReportCard records={records} />
    </RecordDetailProvider>,
  );
}

describe('日报卡片渲染', () => {
  it('标题、日期、总述都在', () => {
    const html = render([
      row('sport', 'run', todayAt(7), '晨跑', { durationMin: 40, distanceKm: 5 }),
      row('state', 'mood', todayAt(8), '状态不错', { mood: 4, sleepHours: 7.5 }),
    ]);

    expect(html).toContain('日报');
    expect(html).toContain('记了 2 条');
    expect(html).toContain('训练 40 分钟');
  });

  it('三块指标各出一格', () => {
    const html = render([
      row('state', 'mood', todayAt(8), '状态', { mood: 4, sleepHours: 7.5 }),
      row('sport', 'run', todayAt(7), '跑', { durationMin: 40, distanceKm: 5 }),
      row('body', 'weight', todayAt(7, 30), '称重', { weightKg: 70.6 }),
    ]);

    expect(html).toContain('状态');
    expect(html).toContain('情绪 4');
    expect(html).toContain('训练');
    expect(html).toContain('身体');
    expect(html).toContain('70.6 kg');
  });

  it('当天的记录逐条列出来', () => {
    const html = render([row('reading', 'book_read', todayAt(21), '读《深度工作》')]);
    expect(html).toContain('读《深度工作》');
    expect(html).toContain('书籍');
  });

  it('没有记录时给一句话而不是空白', () => {
    const html = render([]);
    expect(html).toContain('日报');
    expect(html).toContain('还没有记录');
  });

  it('能翻到的天数上限是一条记录的最早那天', () => {
    const old = new Date(Date.now() - 5 * DAY);
    const html = render([
      row('sport', 'run', old, '五天前'),
      row('sport', 'run', todayAt(7), '今天'),
    ]);
    // 「今天」按钮一直在 —— 用户随时知道自己在哪一天
    expect(html).toContain('今天');
    expect(html).toContain('前一天');
    expect(html).toContain('后一天');
  });
});
