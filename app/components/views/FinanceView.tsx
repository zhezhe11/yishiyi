'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import { Compareable } from '@/components/compare/Compareable';
import { dailySum, summarize } from '@/lib/analysis/series';
import { byDomain, newestFirst, num, occurredAt, payloadOf, str, sumBy } from '@/lib/local/derive';
import type { RecordRow } from '@/lib/db/records';

const TYPE_LABEL: Record<string, string> = {
  income: '收入',
  expense: '支出',
  invest: '投资',
};

export default function FinanceView() {
  const { records, status } = useStore();
  const { open } = useRecordDetail();
  const [adding, setAdding] = useState(false);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  if (!view) return <Loading />;

  return (
    <>
      <div className="view-tools"><button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            记一笔
          </button></div>

      <div className="tiles">
        <div className="tile">
          <div className="tile-k">本月收入</div>
          <div className="tile-v">
            <strong>{fmtWan(view.monthIncome)}</strong>
            <span>元</span>
          </div>
          <div className="tile-d dim">{view.monthLabel}</div>
        </div>
        <Compareable
          item={{
            id: 'finance.expense',
            domain: 'finance',
            label: '支出',
            detail: '每天的支出金额',
            series: view.expenseSeries,
            summary:
              view.expenseAvg === null
                ? undefined
                : `日均 ${Math.round(view.expenseAvg)} 元`,
          }}
        >
          <div className="tile">
            <div className="tile-k">本月支出</div>
            <div className="tile-v">
              <strong>{fmtWan(view.monthExpense)}</strong>
              <span>元</span>
            </div>
            <div className="tile-d dim">共 {view.monthExpenseCount} 笔</div>
          </div>
        </Compareable>
        <div className="tile">
          <div className="tile-k">结余</div>
          <div className="tile-v">
            <strong className={view.monthBalance < 0 ? 'down' : ''}>
              {fmtWan(view.monthBalance)}
            </strong>
            <span>元</span>
          </div>
          <div className={`tile-d ${view.monthBalance >= 0 ? 'up' : 'down'}`}>
            {view.monthBalance >= 0 ? '收大于支' : '支大于收'}
          </div>
        </div>
        <div className="tile">
          <div className="tile-k">储蓄率</div>
          <div className="tile-v">
            <strong>{view.savingsRate ?? '—'}</strong>
            <span>%</span>
          </div>
          <div className="tile-d dim">近 {view.months.length} 个月</div>
        </div>
      </div>

      <div className="card pad">
        <div className="card-h">
          <h3>月度收支</h3>
          <span className="sub">LAST {view.months.length} MONTHS</span>
          <div className="right">
            <span className="badge b-green">收入</span>
            <span className="badge b-red">支出</span>
          </div>
        </div>

        {view.months.length === 0 ? (
          <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有收支记录。</p>
        ) : (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', height: 176, marginTop: 12 }}>
            {view.months.map((m) => (
              <div
                key={m.key}
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  height: '100%',
                  borderRadius: 6,
                  background: m.stage ? 'rgba(176,124,36,.07)' : 'transparent',
                  borderTop: m.stage ? '2px solid rgba(176,124,36,.35)' : '2px solid transparent',
                  paddingTop: 4,
                }}
              >
                {m.stage ? (
                  <span
                    style={{
                      fontSize: 9,
                      color: 'var(--amber)',
                      maxWidth: '100%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {m.stage}
                  </span>
                ) : null}
                <div style={{ display: 'flex', gap: 3, alignItems: 'flex-end', height: 120, marginTop: 'auto' }}>
                  <div
                    title={`收入 ${m.income}`}
                    style={{
                      width: 14,
                      height: `${Math.max(2, (m.income / view.maxMonth) * 100)}%`,
                      background: 'linear-gradient(180deg,var(--blue),var(--green-deep))',
                      borderRadius: '3px 3px 0 0',
                    }}
                  />
                  <div
                    title={`支出 ${m.expense}`}
                    style={{
                      width: 14,
                      height: `${Math.max(2, (m.expense / view.maxMonth) * 100)}%`,
                      background: 'linear-gradient(180deg,var(--red),#8f3429)',
                      borderRadius: '3px 3px 0 0',
                    }}
                  />
                </div>
                <span style={{ fontSize: 9.5, color: 'var(--txt-3)', fontFamily: 'var(--mono)' }}>
                  {m.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="section-title">Recent</div>
      <div className="card pad" style={{ padding: '16px 20px 6px' }}>
        <div className="acts" style={{ margin: '0 -6px' }}>
          {view.recent.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有记录。</p>
          ) : (
            view.recent.map((r) => {
              const p = payloadOf(r);
              const type = str(p, 'type') ?? 'expense';
              const amount = num(p, 'amount') ?? 0;
              return (
                <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                  <div className="rec-date">
                    <b>{occurredAt(r).getDate()}</b>
                    {occurredAt(r).getMonth() + 1}月
                  </div>
                  <div className="rec-body">
                    <div className="rec-title">
                      {r.title ?? TYPE_LABEL[type]}
                      <span className={`badge ${type === 'income' ? 'b-green' : 'b-red'}`}>
                        {type === 'income' ? '+' : '−'}
                        {amount.toLocaleString()}
                      </span>
                      {str(p, 'category') ? (
                        <span className="badge b-gray">{str(p, 'category')}</span>
                      ) : null}
                    </div>
                    <div className="rec-meta">
                      <span>{str(p, 'account') ?? '默认账户'}</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="finance" />
    </>
  );
}

function fmtWan(n: number): string {
  if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(1)} 万`;
  return n.toLocaleString();
}

function buildView(records: RecordRow[]) {
  const fin = byDomain(records, 'finance');
  const expenseSeries = dailySum(
    fin.filter((r) => (str(payloadOf(r), 'type') ?? 'expense') === 'expense'),
    (r) => num(payloadOf(r), 'amount'),
  );
  const expenseSum = summarize(expenseSeries);
  const now = new Date();

  const inMonth = (r: RecordRow, y: number, m: number) => {
    const d = occurredAt(r);
    return d.getFullYear() === y && d.getMonth() === m;
  };

  const monthRecords = fin.filter((r) => inMonth(r, now.getFullYear(), now.getMonth()));
  const sumType = (list: RecordRow[], t: string) =>
    sumBy(
      list.filter((r) => (str(payloadOf(r), 'type') ?? 'expense') === t),
      (r) => num(payloadOf(r), 'amount'),
    );

  const monthIncome = sumType(monthRecords, 'income');
  const monthExpense = sumType(monthRecords, 'expense');
  const monthBalance = monthIncome - monthExpense;

  // 近 6 个月
  // 职业阶段：每个阶段从自己的日期起，到下一个阶段为止
  const stageRecords = records
    .filter((r) => r.domain === 'stage')
    .sort((a, b) => occurredAt(a).getTime() - occurredAt(b).getTime());
  const stagePeriods = stageRecords.map((r, i) => ({
    name: r.title ?? '某个阶段',
    from: occurredAt(r).getTime(),
    to:
      i + 1 < stageRecords.length
        ? occurredAt(stageRecords[i + 1]).getTime()
        : now.getTime(),
  }));

  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const list = fin.filter((r) => inMonth(r, d.getFullYear(), d.getMonth()));
    const p = stagePeriods.find(
      (s) => d.getTime() >= s.from && d.getTime() < s.to,
    );
    return {
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: `${d.getMonth() + 1}月`,
      income: sumType(list, 'income'),
      expense: sumType(list, 'expense'),
      stage: p?.name ?? null,
    };
  });

  const totalIncome = months.reduce((a, m) => a + m.income, 0);
  const totalExpense = months.reduce((a, m) => a + m.expense, 0);
  const savingsRate =
    totalIncome > 0 ? Math.round(((totalIncome - totalExpense) / totalIncome) * 100) : null;

  return {
    months,
    expenseSeries,
    expenseAvg: expenseSum.avg,
    maxMonth: Math.max(1, ...months.flatMap((m) => [m.income, m.expense])),
    monthIncome,
    monthExpense,
    monthBalance,
    monthExpenseCount: monthRecords.filter((r) => (str(payloadOf(r), 'type') ?? 'expense') === 'expense').length,
    monthLabel: `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`,
    savingsRate,
    recent: newestFirst(fin).slice(0, 10),
  };
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>财务</h1>
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}