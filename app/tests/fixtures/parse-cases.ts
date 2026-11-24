/**
 * 解析评测语料。
 *
 * 这些是**真实说法的样本**，不是理想化的例句：带口语、带单位、带多事项。
 * 期望值是按 record-split 的归属规则写死的 —— 改规则时这里也要同步改。
 *
 * 用途：`PARSE_EVAL=1` 时跑真实模型，得到域/kind 的准确率基线。
 * 平时不进 CI —— 它要花真实额度。
 */

import type { ParseCase } from '@/lib/llm/eval';

export const PARSE_CASES: ParseCase[] = [
  // ── 单域、单事项 ────────────────────────────────────────────────
  { text: '今天情绪一般，睡了七个小时', expect: { intent: 'record', records: [{ domain: 'state', kind: 'mood' }, { domain: 'state', kind: 'sleep' }] } },
  { text: '早上体重 70.4 公斤', expect: { intent: 'record', records: [{ domain: 'body', kind: 'weight' }] } },
  { text: '昨天跑了五公里，用了半个小时', expect: { intent: 'record', records: [{ domain: 'sport', kind: 'run' }] } },
  { text: '练了一小时肩', expect: { intent: 'record', records: [{ domain: 'sport', kind: 'lift' }] } },
  { text: '搬到了杭州', expect: { intent: 'record', records: [{ domain: 'stage', kind: 'stage' }] } },
  { text: '拿到阿里的 offer', expect: { intent: 'record', records: [{ domain: 'stage', kind: 'milestone' }] } },
  { text: '昨天面试字节，感觉还行', expect: { intent: 'record', records: [{ domain: 'stage', kind: 'milestone' }] } },

  // ── 归属最容易判错的一组 ────────────────────────────────────────
  { text: '学了 Rust 的异步', expect: { intent: 'record', records: [{ domain: 'skill', kind: 'skill_practice' }] } },
  { text: '刷了两道算法题', expect: { intent: 'record', records: [{ domain: 'skill', kind: 'skill_practice' }] } },
  { text: '听了一集播客', expect: { intent: 'record', records: [{ domain: 'skill', kind: 'skill_practice' }] } },
  { text: '读完《原则》，打了 5 星', expect: { intent: 'record', records: [{ domain: 'reading', kind: 'book_read' }] } },
  { text: '看《原则》第 30 页，记了点笔记', expect: { intent: 'record', records: [{ domain: 'reading', kind: 'book_note' }] } },
  { text: '读了《人类简史》第 100 到 150 页', expect: { intent: 'record', records: [{ domain: 'reading', kind: 'book_read' }] } },

  // ── 其余各域 ───────────────────────────────────────────────────
  { text: '去泉州玩了三天', expect: { intent: 'record', records: [{ domain: 'geo', kind: 'visit' }] } },
  { text: '工资到账 15000', expect: { intent: 'record', records: [{ domain: 'finance', kind: 'income' }] } },
  { text: '买咖啡花了 28 块', expect: { intent: 'record', records: [{ domain: 'finance', kind: 'expense' }] } },
  { text: '今天花了 1280 块住酒店', expect: { intent: 'record', records: [{ domain: 'finance', kind: 'expense' }] } },
  { text: '跟老王吃了顿饭', expect: { intent: 'record', records: [{ domain: 'social', kind: 'meet' }] } },
  { text: '给老周打了个电话', expect: { intent: 'record', records: [{ domain: 'social', kind: 'meet' }] } },
  { text: '和团队复盘了上周的项目', expect: { intent: 'record', records: [{ domain: 'social', kind: 'review' }] } },
  { text: '今天打卡了晨跑习惯', expect: { intent: 'record', records: [{ domain: 'goal', kind: 'habit_checkin' }] } },
  { text: '发布了 growth-app 1.0', expect: { intent: 'record', records: [{ domain: 'work', kind: 'publish' }] } },
  { text: '做了个技术分享演讲', expect: { intent: 'record', records: [{ domain: 'work', kind: 'talk' }] } },
  { text: '考过了 PMP 证书', expect: { intent: 'record', records: [{ domain: 'work', kind: 'cert' }] } },
  { text: '观察到 AI 编程工具正在往 agent 方向走', expect: { intent: 'record', records: [{ domain: 'trend', kind: 'observation' }] } },

  // ── 一句话多件事 ───────────────────────────────────────────────
  {
    text: '今天练了肩，读了《原则》，学了 agent 技能',
    expect: {
      intent: 'record',
      records: [
        { domain: 'sport', kind: 'lift' },
        { domain: 'reading', kind: 'book_read' },
        { domain: 'skill', kind: 'skill_practice' },
      ],
    },
  },
  {
    text: '早上体重 70.4kg，跑了 5 公里用了 32 分钟',
    expect: {
      intent: 'record',
      records: [
        { domain: 'body', kind: 'weight' },
        { domain: 'sport', kind: 'run' },
      ],
    },
  },
  {
    text: '心情不错，精力 4 分',
    expect: {
      intent: 'record',
      records: [
        { domain: 'state', kind: 'mood' },
        { domain: 'state', kind: 'energy' },
      ],
    },
  },

  // ── 不是记录 ───────────────────────────────────────────────────
  { text: '明天准备复习多元分析', expect: { intent: 'plan', records: [] } },
  { text: '我这个月练了几次', expect: { intent: 'query', records: [] } },
];
