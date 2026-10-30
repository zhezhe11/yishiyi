/**
 * 示例数据 —— 首次打开时灌入，让界面不是空的。
 *
 * 全部标记为 source='manual' 且落在独立的本地用户下，
 * 用户可以在「设置 → 数据」里一键清空（§30.6 示例数据）。
 */

import type { DbClient } from '@/lib/db/client';
import { insertRecord } from '@/lib/db/records';
import { upsertEntity } from '@/lib/db/entities';
import { evaluate } from '@/lib/sensitivity/evaluate';
import { POLICY_VERSION } from '@/lib/sensitivity/policy';
import type { Domain } from '@/lib/domain/types';

const DAY = 86_400_000;

function at(daysAgo: number, hour = 20, minute = 0): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setTime(d.getTime() - daysAgo * DAY + hour * 3_600_000 + minute * 60_000);
  return d;
}

interface SeedRecord {
  domain: Domain;
  kind: string;
  at: Date;
  title: string;
  payload: Record<string, unknown>;
  note?: string;
}

const SEED: SeedRecord[] = [
  /* ── 运动 ────────────────────────────────────────────── */
  { domain: 'sport', kind: 'lift', at: at(0, 19), title: '力量训练',
    payload: { sport: 'lift', durationMin: 65, rpe: 8.5, isPb: true,
      sets: [{ weightKg: 120, reps: 5 }, { weightKg: 120, reps: 5 }, { weightKg: 120, reps: 5 }] },
    note: '硬拉 120kg × 3 组，最后一组有点吃力。下次试试 122.5。' },
  { domain: 'sport', kind: 'run', at: at(2, 7), title: '有氧',
    payload: { sport: 'run', durationMin: 40, distanceKm: 5.3 },
    note: '跑步机 8km/h 40 分钟，心率控制在 140 左右。' },
  { domain: 'sport', kind: 'lift', at: at(4, 19), title: '推日',
    payload: { sport: 'lift', durationMin: 55, rpe: 7.5 },
    note: '卧推 80kg × 4 组，肩有点紧。' },
  { domain: 'sport', kind: 'swim', at: at(6, 8), title: '游泳',
    payload: { sport: 'swim', durationMin: 45, distanceKm: 1.5 } },
  { domain: 'sport', kind: 'run', at: at(8, 7), title: '晨跑',
    payload: { sport: 'run', durationMin: 32, distanceKm: 5.1 } },
  { domain: 'sport', kind: 'lift', at: at(9, 19), title: '硬拉日',
    payload: { sport: 'lift', durationMin: 60, rpe: 8, isPb: true },
    note: '硬拉 115kg × 5，比上月多 5kg。' },
  { domain: 'sport', kind: 'run', at: at(12, 7), title: '慢跑',
    payload: { sport: 'run', durationMin: 48, distanceKm: 7.2 } },
  { domain: 'sport', kind: 'lift', at: at(14, 19), title: '腿日',
    payload: { sport: 'lift', durationMin: 70, rpe: 9 } },
  { domain: 'sport', kind: 'run', at: at(17, 7), title: '有氧',
    payload: { sport: 'run', durationMin: 35, distanceKm: 5.5 } },
  { domain: 'sport', kind: 'walk', at: at(20, 18), title: '散步',
    payload: { sport: 'walk', durationMin: 50, distanceKm: 3.8 } },

  /* ── 体重（每 2–3 天一条）────────────────────────────── */
  ...Array.from({ length: 16 }, (_, i) => {
    const days = i * 2;
    const weight = 71.6 - (16 - i) * 0.075 + (i % 3 === 0 ? 0.15 : 0);
    return {
      domain: 'body' as const,
      kind: 'weight',
      at: at(days, 7, 30),
      title: '体重',
      payload: { weightKg: Math.round(weight * 10) / 10 },
    };
  }),

  /* ── 状态 ────────────────────────────────────────────── */
  ...Array.from({ length: 14 }, (_, i) => ({
    domain: 'state' as const,
    kind: 'sleep',
    at: at(i, 7, 0),
    title: '状态',
    payload: {
      sleepHours: [7.2, 6.8, 7.5, 6.2, 7.9, 7.1, 6.5, 8.0, 7.3, 6.9, 7.6, 7.0, 6.4, 7.8][i],
      mood: [4, 3, 4, 3, 5, 4, 3, 5, 4, 3, 4, 4, 3, 5][i],
      energy: [3, 3, 4, 2, 4, 3, 3, 5, 4, 3, 4, 3, 2, 4][i],
      stress: [2, 3, 2, 4, 1, 2, 3, 1, 2, 3, 2, 3, 4, 2][i],
    },
  })),

  /* ── 学习 ────────────────────────────────────────────── */
  { domain: 'skill', kind: 'skill_practice', at: at(0, 22), title: 'Rust 所有权模型',
    payload: { name: 'Rust', category: 'hard', level: 4, source: 'learn',
      topicPath: '技术 > 后端 > Rust', durationMin: 120, progress: 62 },
    note: '借用检查器与生命周期标注，配合《Rust 程序设计语言》第 4、10 章。' },
  { domain: 'skill', kind: 'skill_practice', at: at(2, 21), title: '分布式共识 · Raft',
    payload: { name: '分布式系统', category: 'hard', level: 3, source: 'learn',
      topicPath: '技术 > 系统 > 分布式', durationMin: 90, progress: 30 },
    note: '看了 MIT 6.824 的 lecture 6，选举与日志复制流程画了一遍。' },
  { domain: 'skill', kind: 'skill_practice', at: at(4, 20), title: '产品叙事 · 怎么写清一个功能',
    payload: { name: '产品设计', category: 'soft', level: 5, source: 'practice',
      topicPath: '职业 > 产品', durationMin: 45, progress: 100 },
    note: '拆了 Linear 的 changelog，结论：先说人话，再说细节。' },
  { domain: 'skill', kind: 'skill_practice', at: at(7, 21), title: 'Figma 变量与设计令牌',
    payload: { name: '设计系统', category: 'hard', level: 4, source: 'practice',
      topicPath: '设计 > 系统', durationMin: 60, progress: 80 },
    note: '把三色抽成 token，顺带试了下 modes 做暗色主题。' },
  { domain: 'skill', kind: 'skill_practice', at: at(11, 22), title: 'Tokio 运行时入门',
    payload: { name: 'Rust', category: 'hard', level: 4, source: 'learn',
      topicPath: '技术 > 后端 > Rust', durationMin: 75, progress: 45 } },
  { domain: 'skill', kind: 'skill_practice', at: at(15, 20), title: '用户访谈的提问设计',
    payload: { name: '产品设计', category: 'soft', level: 4, source: 'practice',
      topicPath: '职业 > 产品', durationMin: 50, progress: 70 } },

  /* ── 技能等级（喂技能雷达）────────────────────────────── */
  { domain: 'skill', kind: 'skill_level', at: at(5, 12), title: 'Rust',
    payload: { name: 'Rust', category: 'hard', level: 4, source: 'learn' } },
  { domain: 'skill', kind: 'skill_level', at: at(5, 12), title: '产品设计',
    payload: { name: '产品设计', category: 'soft', level: 5, source: 'practice' } },
  { domain: 'skill', kind: 'skill_level', at: at(5, 12), title: '摄影',
    payload: { name: '摄影', category: 'soft', level: 4, source: 'practice' } },
  { domain: 'skill', kind: 'skill_level', at: at(5, 12), title: 'TypeScript',
    payload: { name: 'TypeScript', category: 'hard', level: 5, source: 'use' } },
  { domain: 'skill', kind: 'skill_level', at: at(5, 12), title: '分布式系统',
    payload: { name: '分布式系统', category: 'hard', level: 3, source: 'learn' } },

  /* ── 城市 ────────────────────────────────────────────── */
  { domain: 'geo', kind: 'residence', at: at(200), title: '杭州 · 居住',
    payload: { place: '杭州', country: '中国', placeType: 'city', purpose: 'live', days: 210, rating: 4.5 } },
  { domain: 'geo', kind: 'visit', at: at(28), title: '泉州',
    payload: {
      place: '泉州', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4.5, cost: 1280,
      tags: ['小吃', '古城', '适合慢走'],
      highlight: '开元寺清晨、西街夜市',
      avoid: '节假日民宿翻三倍',
    },
    note: '半城烟火半城仙。西街晚上很吵但很上瘾，面线糊连吃三天。' },
  { domain: 'geo', kind: 'visit', at: at(52), title: '厦门',
    payload: { place: '厦门', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 4.5, cost: 1600, tags: ['海', '骑行'] } },
  { domain: 'geo', kind: 'visit', at: at(76), title: '成都',
    payload: {
      place: '成都', country: '中国', placeType: 'city', purpose: 'travel',
      days: 5, rating: 5, cost: 2140,
      tags: ['茶馆', '火锅', '生活感'],
      highlight: '人民公园鹤鸣茶社',
      avoid: '网红火锅排队两小时',
    },
    note: '节奏很舒服，下午三点茶馆里全是人。想搬过去住两个月。' },
  { domain: 'geo', kind: 'visit', at: at(110), title: '西安',
    payload: {
      place: '西安', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 1900,
      tags: ['古城', '碳水'],
      highlight: '早上六点的城墙',
      avoid: '回民街人挤人',
    },
    note: '国庆的西安，回民街人挤人，但早上六点的城墙真的值。' },
  { domain: 'geo', kind: 'visit', at: at(150), title: '东京',
    payload: { place: '东京', country: '日本', placeType: 'city', purpose: 'travel',
      days: 5, rating: 4.5, cost: 9800, tags: ['城市', '走路'] } },
  { domain: 'geo', kind: 'visit', at: at(168), title: '香港',
    payload: {
      place: '香港', country: '中国', placeType: 'city', purpose: 'travel',
      days: 4, rating: 3, cost: 5600,
      tags: ['城市', '走路', '偏贵'],
      highlight: '叮叮车全程、上环小店',
      avoid: '节假日房价离谱',
    },
    note: '走路走到腿断。叮叮车比地铁有意思，晚上维港风大。' },
  { domain: 'geo', kind: 'visit', at: at(210), title: '北京',
    payload: { place: '北京', country: '中国', placeType: 'city', purpose: 'travel',
      days: 4, rating: 4.5, cost: 3200, tags: ['历史', '走断腿'] } },
  { domain: 'geo', kind: 'visit', at: at(240), title: '上海',
    payload: { place: '上海', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 2800, tags: ['城市'] } },
  { domain: 'geo', kind: 'visit', at: at(255), title: '苏州',
    payload: { place: '苏州', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 3.5, cost: 900, tags: ['园林'] } },
  { domain: 'geo', kind: 'visit', at: at(270), title: '南京',
    payload: { place: '南京', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 4, cost: 1100, tags: ['历史'] } },
  { domain: 'geo', kind: 'visit', at: at(285), title: '宁波',
    payload: { place: '宁波', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 3, cost: 700 } },
  { domain: 'geo', kind: 'visit', at: at(300), title: '青岛',
    payload: { place: '青岛', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 1800, tags: ['海', '啤酒'] } },
  { domain: 'geo', kind: 'visit', at: at(315), title: '昆明',
    payload: { place: '昆明', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 1500 } },
  { domain: 'geo', kind: 'visit', at: at(330), title: '武汉',
    payload: { place: '武汉', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 3.5, cost: 800 } },
  { domain: 'geo', kind: 'visit', at: at(345), title: '长沙',
    payload: { place: '长沙', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 1200, tags: ['夜宵'] } },
  { domain: 'geo', kind: 'visit', at: at(360), title: '广州',
    payload: { place: '广州', country: '中国', placeType: 'city', purpose: 'travel',
      days: 2, rating: 3.5, cost: 1400 } },
  { domain: 'geo', kind: 'visit', at: at(375), title: '深圳',
    payload: { place: '深圳', country: '中国', placeType: 'city', purpose: 'work',
      days: 2, rating: 3.5, cost: 1600 } },
  { domain: 'geo', kind: 'visit', at: at(390), title: '重庆',
    payload: { place: '重庆', country: '中国', placeType: 'city', purpose: 'travel',
      days: 3, rating: 4, cost: 1300, tags: ['火锅', '3D 城市'] } },
  // 坐标库里没有的城市 —— 会单独列在「不在图上的」
  { domain: 'geo', kind: 'visit', at: at(400), title: '景德镇',
    payload: { place: '景德镇', country: '中国', placeType: 'city', purpose: 'travel', days: 2, rating: 4 } },

  /* ── 阅读 ────────────────────────────────────────────── */
  { domain: 'reading', kind: 'book_read', at: at(1, 22), title: '《纳瓦尔宝典》',
    payload: { title: '纳瓦尔宝典', author: 'Eric Jorgenson', status: 'reading',
      pages: 268, topics: ['思维', '财富'] },
    note: '读到 68%，记了 4 条划线。' },
  { domain: 'reading', kind: 'book_read', at: at(18, 22), title: '《人类简史》',
    payload: { title: '人类简史', author: '尤瓦尔·赫拉利', status: 'finished',
      rating: 5, pages: 440, topics: ['历史', '人类学'] } },
  { domain: 'reading', kind: 'book_read', at: at(40, 22), title: '《设计心理学》',
    payload: { title: '设计心理学', author: '唐·诺曼', status: 'finished',
      rating: 4, pages: 320, topics: ['设计', '认知'] } },
  { domain: 'reading', kind: 'book_read', at: at(64, 22), title: '《深度工作》',
    payload: { title: '深度工作', author: '卡尔·纽波特', status: 'finished',
      rating: 4, pages: 280, topics: ['效率'] } },

  /* ── 未来趋势（设计稿独有）────────────────────────────── */
  { domain: 'trend', kind: 'observation', at: at(3, 21), title: 'AI 应用层：从工具使用者到工作流设计者',
    payload: { title: 'AI 应用层：从工具使用者到工作流设计者', scope: 'society',
      horizon: 'mid', status: 'tracking', confidence: 72 },
    note: '追加节点：工作流编排成为新入口。' },
  { domain: 'trend', kind: 'observation', at: at(9, 21), title: '个人：技术纵深正在让位于产品广度',
    payload: { title: '个人：技术纵深正在让位于产品广度', scope: 'personal',
      horizon: 'mid', status: 'tracking', confidence: 58 },
    note: '接了两个独立项目之后，发现自己花在沟通和拆需求上的时间更多了。' },

  /* ── 事件时间线 ───────────────────────────────────────── */
  { domain: 'stage', kind: 'milestone', at: at(200), title: '搬到杭州，开始独立接项目',
    payload: { track: 'career', stageTitle: '独立开发者', startDate: '', isCurrent: true,
      detail: '从全职转成独立接项目，第一个客户是前同事介绍。' } },
  { domain: 'stage', kind: 'milestone', at: at(380), title: '晋升为高级工程师',
    payload: { track: 'career', stageTitle: '高级工程师', startDate: '' } },

  /* ── 人际 ────────────────────────────────────────────── */
  { domain: 'social', kind: 'meet', at: at(6, 19), title: '和老周吃饭',
    payload: { personName: '老周', relation: '前同事', activity: 'meet', durationMin: 120 },
    note: '聊了各自最近的活，他那边在招人。' },
  { domain: 'social', kind: 'event', at: at(21, 15), title: '产品分享会',
    payload: { personName: '社群', relation: '同行', activity: 'event' } },

  /* ── 作品 ────────────────────────────────────────────── */
  { domain: 'work', kind: 'project', at: at(35, 18), title: 'growth-app',
    payload: { title: 'growth-app', workType: 'project',
      url: 'https://github.com/me/growth-app', visible: true } },
  { domain: 'work', kind: 'project', at: at(70, 18), title: '内部数据看板',
    payload: { title: '内部数据看板', workType: 'project', visible: false } },
];

/** 只有空库时才灌示例数据；返回是否灌了 */
export async function seedIfEmpty(
  db: DbClient,
  userId: string,
): Promise<boolean> {
  const rows = await db.query<{ n: string }>(
    'select count(*)::text as n from record where user_id = $1 and deleted_at is null',
    [userId],
  );
  if (Number(rows[0]?.n ?? 0) > 0) return false;

  // 整批放进一个事务 —— 中途被打断（热重载、关页面）就当作没灌过，
  // 否则会留下一半数据，而下次启动看到"有记录"就再也不会补全。
  await db.transaction(async (tx) => {
    for (const item of SEED) {
      const verdict = evaluate({
        domain: item.domain,
        payload: item.payload,
        note: item.note ?? null,
        source: { type: 'manual' },
        providerTier: 'trusted',
        redact: { counts: {}, personCount: 0 },
      });

      await insertRecord(tx, {
        userId,
        domain: item.domain,
        kind: item.kind,
        occurredAt: item.at,
        title: item.title,
        note: item.note ?? null,
        payload: item.payload,
        confidence: 1,
        verdict,
        policyVersion: POLICY_VERSION,
        source: 'manual',
      });
    }

    // 技能实体 —— 让"技能"视图有东西可选
    for (const [name, attrs] of [
      ['Rust', { category: 'hard' }],
      ['TypeScript', { category: 'hard' }],
      ['产品设计', { category: 'soft' }],
      ['分布式系统', { category: 'hard' }],
      ['摄影', { category: 'soft' }],
      ['设计系统', { category: 'hard' }],
    ] as const) {
      await upsertEntity(tx, { userId, type: 'skill', name, attrs });
    }
  });

  return true;
}

/** 清空示例数据（保留用户自己写的） */
export async function clearSeed(db: DbClient, userId: string): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `update record set deleted_at = now(), updated_at = now()
      where user_id = $1 and deleted_at is null
      returning id`,
    [userId],
  );
  return rows.length;
}