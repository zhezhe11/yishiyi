/**
 * 壹时一导出包的导入。
 *
 * 这条路存在的理由很具体：浏览器里的数据按来源域名隔离 ——
 * **部署到自己的服务器就是另一个域名，另一个空库**。导出的 JSON 是搬数据的唯一通道。
 */

import { describe, expect, it } from 'vitest';

import { parseYishiyiJson, looksLikeExport } from '@/lib/import/yishiyi-json';

const bundle = {
  format: 'yishiyi-export',
  version: 1,
  exportedAt: '2026-11-06T00:00:00.000Z',
  records: [
    {
      id: 'r1',
      domain: 'sport',
      kind: 'run',
      occurred_at: '2026-11-01T08:00:00.000Z',
      title: '晨跑',
      note: null,
      payload: { sport: 'run', distanceKm: 5, durationMin: 32 },
    },
    {
      id: 'r2',
      domain: 'geo',
      kind: 'visit',
      occurred_at: '2026-10-04T08:00:00.000Z',
      title: '泉州',
      note: '西街夜市',
      payload: { place: '泉州', days: 3 },
    },
  ],
  entities: [
    { id: 'e1', type: 'place', name: '泉州', aliases: [], attrs: {} },
    { id: 'e2', type: 'skill', name: 'Rust', aliases: [], attrs: {} },
  ],
  entityLinks: [
    { from_id: 'e1', to_id: 'e2', rel: 'related', weight: 0.5, occurred_at: null },
  ],
  metrics: [],
  providers: [],
  terms: [],
  queue: [],
  audit: [],
};

describe('导出包导入', () => {
  it('不是 JSON 就跳过', () => {
    const r = parseYishiyiJson('{ 这不是 json');
    expect(r.records).toHaveLength(0);
    expect(r.stats.skipped).toBe(1);
  });

  it('格式不对就跳过', () => {
    const r = parseYishiyiJson(JSON.stringify({ hello: 'world' }));
    expect(r.records).toHaveLength(0);
    expect(r.warnings[0].reason).toContain('不是壹时一导出包');
  });

  it('记录按域与时间带出来', () => {
    const r = parseYishiyiJson(JSON.stringify(bundle));
    expect(r.records).toHaveLength(2);
    expect(r.records[0].domain).toBe('sport');
    expect(r.records[0].kind).toBe('run');
    expect(r.records[0].occurredAt).toBe('2026-11-01T08:00:00.000Z');
    expect(r.records[0].fields).toEqual({ sport: 'run', distanceKm: 5, durationMin: 32 });
    expect(r.records[0].sourceRef).toBe('r1');
  });

  it('未知域的记录被跳过并说明原因', () => {
    const bad = {
      ...bundle,
      records: [
        ...bundle.records,
        { id: 'r3', domain: '不存在', kind: 'x', occurred_at: '2026-11-01T08:00:00.000Z', payload: {} },
      ],
    };
    const r = parseYishiyiJson(JSON.stringify(bad));
    expect(r.records).toHaveLength(2);
    expect(r.stats.skippedBy['未知域']).toBe(1);
    expect(r.warnings.some((w) => w.reason.includes('未知域'))).toBe(true);
  });

  it('域里没有的 kind 也跳过', () => {
    const bad = {
      ...bundle,
      records: [
        { id: 'r4', domain: 'sport', kind: '游泳比赛', occurred_at: '2026-11-01T08:00:00.000Z', payload: {} },
      ],
    };
    const r = parseYishiyiJson(JSON.stringify(bad));
    expect(r.records).toHaveLength(0);
    expect(r.stats.skippedBy['域里没有这个 kind']).toBe(1);
  });

  it('时间坏的记录被跳过', () => {
    const bad = {
      ...bundle,
      records: [{ id: 'r5', domain: 'sport', kind: 'run', occurred_at: '不是时间', payload: {} }],
    };
    const r = parseYishiyiJson(JSON.stringify(bad));
    expect(r.records).toHaveLength(0);
    expect(r.stats.skippedBy['时间不对']).toBe(1);
  });

  it('实体与关系带出来，关系用名字而不是 uuid', () => {
    const r = parseYishiyiJson(JSON.stringify(bundle));
    expect(r.entities).toHaveLength(2);
    expect(r.links).toHaveLength(1);
    expect(r.links[0].from).toEqual({ type: 'place', name: '泉州' });
    expect(r.links[0].to).toEqual({ type: 'skill', name: 'Rust' });
    expect(r.links[0].rel).toBe('related');
  });

  it('关系两端对不上就跳过', () => {
    const bad = {
      ...bundle,
      entityLinks: [{ from_id: 'e1', to_id: '不存在的', rel: 'related' }],
    };
    const r = parseYishiyiJson(JSON.stringify(bad));
    expect(r.links).toHaveLength(0);
    expect(r.stats.skippedBy['关系两端对不上']).toBe(1);
  });

  it('认得出是不是导出包', () => {
    expect(looksLikeExport(JSON.stringify(bundle))).toBe(true);
    expect(looksLikeExport('{}')).toBe(false);
    expect(looksLikeExport('不是 json')).toBe(false);
  });
});
