'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Icon, type IconName } from '@/components/ui/Icon';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { ChipSelect } from '@/components/ui/ChipSelect';
import { Swimlane } from '@/components/charts/Swimlane';
import { DigestCard } from '@/components/digest/DigestCard';
import { TodoCard } from '@/components/home/TodoCard';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import {
  countSince,
  dailyCounts,
  fmtDay,
  newestFirst,
  occurredAt,
  relativeTime,
  startOfDay,
  streakDays,
} from '@/lib/local/derive';
import { DOMAIN_META } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

interface ModuleCard {
  key: string;
  name: string;
  href: string;
  icon: IconName;
  count: number;
  desc: string;
  meta: string;
  tone?: 'green';
}

export default function OverviewPage() {
  const { records, status } = useStore();
  const { open: openRecord } = useRecordDetail();
  const [adding, setAdding] = useState(false);
  const [days, setDays] = useState(90);

  // 数据就绪前不算任何东西 —— 预渲染阶段读当前时间会被 Next 拦下
  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

  if (status === 'loading') return <Loading />;
  if (status === 'error') return <ErrorState />;
  if (!view) return <Loading />;

  const now = new Date();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>总览</h1>
          <p>
            {now.getMonth() + 1} 月 {now.getDate()} 日 · {weekday(now)}
          </p>
        </div>
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" strokeWidth={2} />
            新建记录
          </button>
        </div>
      </div>

      <div className="hero">
        <div>
          <h2>
            你已经记录了 <b>{view.total}</b> 条人生切片，覆盖 <b>{view.dimensionCount}</b> 个维度。
          </h2>
          <div className="hero-stats">
            <div className="hstat">
              <div className="k">今日记录</div>
              <div className="v">
                {view.today}
                <small>条</small>
              </div>
            </div>
            <div className="hstat">
              <div className="k">本周</div>
              <div className="v">
                {view.thisWeek}
                <small>条</small>
              </div>
            </div>
            <div className="hstat">
              <div className="k">连续打卡</div>
              <div className="v">
                {view.streak}
                <small>天</small>
              </div>
            </div>
          </div>
          <div className="hero-foot">
            <span className="tag">{view.delta}</span>
            <span>{view.deltaText}</span>
          </div>
        </div>

        <div className="spark">
          <div className="spark-top">
            <span>近 14 天记录</span>
            <span>峰值 {view.peak}</span>
          </div>
          <div className="bars">
            {view.bars.map((b, i) => (
              <i
                key={i}
                className={`${b.isPeak ? 'peak' : ''}${b.isToday ? ' on' : ''}`.trim()}
                style={{ height: `${b.pct}%` }}
              />
            ))}
          </div>
          <div className="bars-x">
            <span>{view.xLabels[0]}</span>
            <span>{view.xLabels[1]}</span>
            <span>{view.xLabels[2]}</span>
          </div>
        </div>
      </div>

      {/* 宽屏上待办和日报并排 —— 两张都是「今天要看的」，竖着叠要多滚一屏 */}
      <div className="home-pair">
        <TodoCard />
        <DigestCard />
      </div>

      <div className="section-title">
        时间轴
        <span className="link" style={{ marginLeft: 'auto' }}>
          <ChipSelect
            ariaLabel="时间轴范围"
            value={String(days)}
            onChange={(v) => setDays(Number(v))}
            chipStyle={{ height: 22, fontSize: 11 }}
            options={[30, 90, 180, 365].map((d) => ({
              value: String(d),
              label: d === 365 ? '一年' : `${d} 天`,
            }))}
          />
        </span>
      </div>
      <div className="card pad">
        <Swimlane records={records} days={days} />
      </div>

      <div className="section-title">模块</div>
      <div className="mods">
        {view.modules.map((m) => (
          <Link key={m.key} href={m.href} className={`mod${m.tone ? ' green' : ''}`}>
            <div className="mod-top">
              <div className="mod-ico">
                <Icon name={m.icon} strokeWidth={1.8} />
              </div>
              <div className="mod-name">{m.name}</div>
              <div className="mod-count">{m.count}</div>
            </div>
            <div className="mod-desc">{m.desc}</div>
            <div className="mod-meta">{m.meta}</div>
          </Link>
        ))}
      </div>

      <div className="section-title">
        最近活动
        <Link href="/records" className="link">
          全部记录 →
        </Link>
      </div>
      <div className="card pad" style={{ padding: '8px 6px' }}>
        <div className="acts">
          {view.recent.length === 0 ? (
            <div className="act">
              <i className="act-dot" style={{ background: 'var(--line-2)' }} />
              <div className="act-txt">还没有记录，点右上角「新建记录」开始</div>
            </div>
          ) : (
            view.recent.map((r) => {
              const meta = DOMAIN_META[r.domain as keyof typeof DOMAIN_META];
              return (
                <button
                  type="button"
                  className="act"
                  key={r.id}
                  onClick={() => openRecord(r.id)}
                >
                  <i
                    className="act-dot"
                    style={{ background: meta?.dot ?? 'var(--txt-3)' }}
                  />
                  <div className="act-txt">
                    <b>{r.title ?? '未命名'}</b>
                    {r.note ? ` · ${truncate(r.note, 42)}` : ''}
                  </div>
                  <span className="act-tag">{meta?.short ?? r.domain}</span>
                  <span className="act-time">{relativeTime(occurredAt(r))}</span>
                </button>
              );
            })
          )}
        </div>
      </div>

      <QuickAdd open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

/* ------------------------------------------------------------------ */

function buildView(records: RecordRow[]) {
  const total = records.length;
  const today = startOfDay(new Date()).getTime();
  const todayCount = records.filter(
    (r) => startOfDay(occurredAt(r)).getTime() === today,
  ).length;
  const streak = streakDays(records);
  const dimensionCount = new Set(records.map((r) => r.domain)).size;

  const last14 = dailyCounts(records, 14);
  const peak = Math.max(1, ...last14.map((d) => d.count));
  const bars = last14.map((d, i) => ({
    pct: Math.max(8, Math.round((d.count / peak) * 100)),
    isPeak: d.count === peak && d.count > 0,
    isToday: i === last14.length - 1,
  }));

  const thisWeek = countSince(records, 7);
  const lastWeek = records.filter((r) => {
    const t = occurredAt(r).getTime();
    return t >= Date.now() - 14 * 86_400_000 && t < Date.now() - 7 * 86_400_000;
  }).length;
  const deltaNum =
    lastWeek === 0
      ? thisWeek > 0
        ? 100
        : 0
      : Math.round(((thisWeek - lastWeek) / lastWeek) * 100);
  const delta = `${deltaNum >= 0 ? '+' : ''}${deltaNum}%`;
  const deltaText =
    lastWeek === 0
      ? '这是第一周，先记起来'
      : `比上周${deltaNum >= 0 ? '多' : '少'}记了 ${Math.abs(thisWeek - lastWeek)} 条`;

  return {
    total,
    today: todayCount,
    streak,
    dimensionCount,
    peak,
    bars,
    xLabels: [
      `${last14[0].date.getMonth() + 1}/${last14[0].date.getDate()}`,
      `${last14[6].date.getMonth() + 1}/${last14[6].date.getDate()}`,
      `${last14[13].date.getMonth() + 1}/${last14[13].date.getDate()}`,
    ],
    delta,
    deltaText,
    thisWeek,
    modules: buildModules(records),
    recent: newestFirst(records).slice(0, 6),
  };
}

function buildModules(records: RecordRow[]): ModuleCard[] {
  const of = (d: string) => records.filter((r) => r.domain === d);
  const latest = (list: RecordRow[]) => newestFirst(list)[0];

  const sport = of('sport');
  const skillPractice = of('skill').filter((r) => r.kind === 'skill_practice');
  const skillLevel = of('skill').filter((r) => r.kind === 'skill_level');
  const trend = of('trend');
  const stage = of('stage');
  const geo = of('geo');
  const reading = of('reading');

  const lastSport = latest(sport);
  const lastSkill = latest(skillPractice);
  const lastTrend = latest(trend);
  const lastStage = latest(stage);
  const lastGeo = latest(geo);
  const lastBook = latest(reading);

  return [
    {
      key: 'fitness',
      name: '健身',
      href: '/body',
      icon: 'dumbbell',
      count: sport.length,
      desc: lastSport?.title ?? '还没有训练记录',
      meta: lastSport ? relativeTime(occurredAt(lastSport)) : '还没开始',
    },
    {
      key: 'learning',
      name: '学习记录',
      href: '/growth',
      icon: 'bookOpen',
      count: skillPractice.length,
      desc: lastSkill?.title ?? '还没有学习记录',
      meta:
        (lastSkill?.payload as { topicPath?: string })?.topicPath ?? '学习',
      tone: 'green',
    },
    {
      key: 'skills',
      name: '我的技能',
      href: '/growth?tab=skills',
      icon: 'sparkle',
      count: new Set(
        skillLevel.map((r) => (r.payload as { name?: string })?.name),
      ).size,
      desc: lastSkill
        ? `${(lastSkill.payload as { name?: string })?.name ?? ''} · 正在练`
        : '还没有技能',
      meta: `${skillLevel.length} 条等级记录`,
    },
    {
      key: 'trends',
      name: '未来趋势',
      href: '/timeline?tab=trends',
      icon: 'trend',
      count: trend.length,
      desc: lastTrend?.title ?? '还没有追踪任何趋势',
      meta: lastTrend ? '追踪中' : '还没开始',
    },
    {
      key: 'timeline',
      name: '事件时间线',
      href: '/timeline',
      icon: 'timeline',
      count: stage.length,
      desc: lastStage?.title ?? '还没有里程碑',
      meta: lastStage ? fmtDay(occurredAt(lastStage)) : '还没开始',
    },
    {
      key: 'cities',
      name: '城市足迹',
      href: '/journey',
      icon: 'pin',
      count: new Set(geo.map((r) => (r.payload as { place?: string })?.place)).size,
      desc: lastGeo?.title ?? '还没有城市记录',
      meta: `${geo.length} 次到访`,
      tone: 'green',
    },
    {
      key: 'books',
      name: '书籍',
      href: '/journey?tab=books',
      icon: 'book',
      count: reading.length,
      desc: lastBook?.title ?? '还没有读书记录',
      meta: `${reading.filter((r) => (r.payload as { status?: string })?.status === 'finished').length} 本读完`,
    },
  ];
}

function weekday(d: Date): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>正在打开数据库…</h1>
        <p>首次启动会在浏览器里建库</p>
      </div>
    </div>
  );
}

function ErrorState() {
  return (
    <div className="page-head">
      <div>
        <h1>数据库打不开</h1>
        <p>可能是浏览器禁用了 IndexedDB。无痕模式下也会这样。</p>
      </div>
    </div>
  );
}