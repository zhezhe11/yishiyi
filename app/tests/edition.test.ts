/**
 * 版面解析。
 *
 * 要能读两种东西：我们自己产的版面，和情报站（参照项目）的历史版面。
 * 后者字段名略有出入（rawCollected / total / footerNote），解析要容错。
 */

import { describe, expect, it } from 'vitest';

import { normalizeEdition } from '@/lib/digest/edition';

const item = {
  id: 'h1',
  title: '美国中期选举反噬数据中心扩张',
  source: '多源交叉（TechCrunch、MIT TR）',
  time: '2026-11-06 至 2026-11-07',
  url: 'https://techcrunch.com/x',
  verdict: '已证实',
  confidence: '高',
  level: 'A',
  priority: 'P0',
  R: 3,
  I: 5,
  U: 2,
  lead: '事实：41 项公投中 40 项倾向限制。',
  impact: '算力扩张政治成本上升。',
};

/** 情报站导出的形状 */
const infohub = {
  date: '2026-11-07',
  weekday: '星期六',
  issue: '第 001 期',
  stats: { rawCollected: 88, total: 29, verified: 12, note: 'RSS 68 + 政策 2' },
  headline: item,
  columns: [
    {
      title: '政策与监管',
      items: [
        { ...item, id: 'pol-1', title: '国办发布文件', url: 'https://gov.cn/x', source: '中国政府网' },
      ],
    },
  ],
  assessment: {
    climate: '两股力量同时收紧。',
    fit: '与你的 AI 方向相关。',
    shortTerm: '短期看政策细则。',
    midTerm: '中期看岗位需求。',
    actions: ['读完文件原文', '关注配套细则'],
  },
  predictions: [
    {
      domain: '中国 AI 就业政策',
      trend: '从鼓励转向「技术 + 就业」双目标',
      confidence: '中',
      evidence: ['文件标题', '同期发文', '地方配套'],
      watch: '配套细则的量化指标',
      falsify: '如果细则只谈产业不谈就业',
    },
  ],
  footerNote: '本期 RSS 68 条，B站接口被风控未取到。',
  version: 7,
};

describe('解析情报站形状', () => {
  const res = normalizeEdition(infohub);

  it('能读', () => {
    expect(res.ok).toBe(true);
  });

  it('基本信息', () => {
    if (!res.ok) return;
    expect(res.edition.date).toBe('2026-11-07');
    expect(res.edition.weekday).toBe('星期六');
    expect(res.edition.issue).toBe('第 001 期');
  });

  it('stats 的别名映射', () => {
    if (!res.ok) return;
    expect(res.edition.stats.raw).toBe(88); // rawCollected → raw
    expect(res.edition.stats.kept).toBe(29); // total → kept
    expect(res.edition.stats.verified).toBe(12);
    expect(res.edition.stats.sources).toBe(2); // 头条 + 栏目各一个来源
  });

  it('头条的 lead 映射到 summary', () => {
    if (!res.ok) return;
    expect(res.edition.headline?.summary).toContain('41 项公投');
    expect(res.edition.headline?.impact).toContain('政治成本');
    expect(res.edition.headline?.level).toBe('A');
    expect(res.edition.headline?.priority).toBe('P0');
  });

  it('栏目与评估、预测', () => {
    if (!res.ok) return;
    expect(res.edition.columns).toHaveLength(1);
    expect(res.edition.columns[0].title).toBe('政策与监管');
    expect(res.edition.assessment?.actions).toHaveLength(2);
    expect(res.edition.predictions[0].evidence).toHaveLength(3);
    expect(res.edition.footer).toContain('B站');
  });
});

describe('容错', () => {
  it('缺日期直接报错', () => {
    const res = normalizeEdition({ columns: [] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('日期');
  });

  it('既没头条也没栏目不算版面', () => {
    const res = normalizeEdition({ date: '2026-11-07', columns: [] });
    expect(res.ok).toBe(false);
  });

  it('套在 edition 字段里也能读', () => {
    const res = normalizeEdition({ edition: { date: '2026-11-07', headline: item } });
    expect(res.ok).toBe(true);
  });

  it('issue 是数字时补成「第 N 期」', () => {
    const res = normalizeEdition({ date: '2026-11-07', headline: item, issue: 7 });
    if (res.ok) expect(res.edition.issue).toBe('第 007 期');
  });

  it('缺 weekday 时按日期推', () => {
    const res = normalizeEdition({ date: '2026-11-21', headline: item });
    if (res.ok) expect(res.edition.weekday).toBe('周六');
  });

  it('不认识的分级/结论给安全默认', () => {
    const res = normalizeEdition({
      date: '2026-11-07',
      columns: [{ title: '栏目', items: [{ title: '条目', url: 'https://a.com', level: 'X' }] }],
    });
    if (res.ok) {
      const it = res.edition.columns[0].items[0];
      expect(it.level).toBe('C');
      expect(it.verdict).toBe('未核验');
      expect(it.priority).toBe('P2');
    }
  });

  it('没有链接的条目也留着，只是标记出来', () => {
    const res = normalizeEdition({
      date: '2026-11-07',
      columns: [{ title: '栏目', items: [{ title: '没链接的条目' }] }],
    });
    if (res.ok) {
      expect(res.edition.columns[0].items[0].url).toBe('');
      expect(res.edition.columns[0].items[0].title).toBe('没链接的条目');
    }
  });

  it('没有标题的条目丢掉', () => {
    const res = normalizeEdition({
      date: '2026-11-07',
      columns: [{ title: '栏目', items: [{ url: 'https://a.com' }] }],
    });
    expect(res.ok).toBe(false);
  });

  it('R/I/U 会被夹到 0–5', () => {
    const res = normalizeEdition({
      date: '2026-11-07',
      columns: [{ title: '栏目', items: [{ title: 'x', R: 9, I: -2, U: 3.4 }] }],
    });
    if (res.ok) {
      const it = res.edition.columns[0].items[0];
      expect(it.R).toBe(5);
      expect(it.I).toBe(0);
      expect(it.U).toBe(3);
    }
  });

  it('不是对象就报错，不抛', () => {
    expect(normalizeEdition(null).ok).toBe(false);
    expect(normalizeEdition('x').ok).toBe(false);
    expect(normalizeEdition([]).ok).toBe(false);
  });
});

describe('核验结论', () => {
  const withVerdict = (verdict: unknown) =>
    normalizeEdition({
      date: '2026-11-07',
      columns: [{ title: '栏目', items: [{ title: 'x', url: 'https://a.com', verdict }] }],
    });

  it('情报站的「媒体单源」也能认 —— 不能被当成未核验', () => {
    const res = withVerdict('媒体单源');
    if (res.ok) expect(res.edition.columns[0].items[0].verdict).toBe('媒体单源');
  });

  it('五档之外的给未核验', () => {
    const res = withVerdict('大概是真的');
    if (res.ok) expect(res.edition.columns[0].items[0].verdict).toBe('未核验');
  });
});
