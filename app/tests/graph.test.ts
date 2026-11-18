/**
 * 关系网：日记里提到了什么、图怎么拼、布局与投影、日记落库。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { findMentions, splitMentions } from '@/lib/journal/mentions';
import { buildGraph, DOMAIN_ROUTE, hubId, journalNodeId, neighborsOf } from '@/lib/graph/build';
import { createSim, extent, project, step, warmUp } from '@/lib/graph/force3d';
import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { addJournal, deleteJournal, listJournal, updateJournal } from '@/lib/db/journal';
import { upsertEntity } from '@/lib/db/entities';
import { loadGraphInput } from '@/lib/db/graph';

const known = [
  { id: 'q', name: '泉州', type: 'place' },
  { id: 'b', name: '纳瓦尔宝典', type: 'book' },
  { id: 'n', name: '纳瓦尔', type: 'person' },
  { id: 'x', name: '书', type: 'topic' },
];

describe('日记里提到了什么', () => {
  it('已有的名字直接写在正文里就算', () => {
    const m = findMentions('今天在泉州看海', known);
    expect(m.map((x) => x.name)).toEqual(['泉州']);
    expect(m[0]).toMatchObject({ id: 'q', explicit: false });
  });

  it('长名字优先 —— 纳瓦尔宝典不会再拆出一个纳瓦尔', () => {
    const m = findMentions('读完了纳瓦尔宝典', known);
    expect(m.map((x) => x.name)).toEqual(['纳瓦尔宝典']);
  });

  it('两处都出现时各算各的', () => {
    const m = findMentions('纳瓦尔说过，纳瓦尔宝典里也写了', known);
    expect(m.map((x) => x.name).sort()).toEqual(['纳瓦尔', '纳瓦尔宝典'].sort());
  });

  it('单字不自动匹配', () => {
    expect(findMentions('一本书', known)).toEqual([]);
  });

  it('[[新词]] 建成关键词；[[已有]] 连到已有的', () => {
    const m = findMentions('想到 [[专注力]] 和 [[泉州]]', known);
    expect(m).toEqual([
      { id: null, name: '专注力', type: 'topic', explicit: true },
      { id: 'q', name: '泉州', type: 'place', explicit: true },
    ]);
  });

  it('同一个词只算一次，大小写不敏感', () => {
    const k = [{ id: 'r', name: 'Rust', type: 'skill' }];
    expect(findMentions('rust 和 RUST，还有 [[Rust]]', k)).toHaveLength(1);
  });

  it('把正文切成可点的片段', () => {
    const parts = splitMentions('在泉州想到 [[专注力]]。', [
      { id: 'q', name: '泉州' },
      { id: 't', name: '专注力' },
    ]);
    expect(parts).toEqual([
      { text: '在' },
      { text: '泉州', id: 'q' },
      { text: '想到 ' },
      { text: '专注力', id: 't' },
      { text: '。' },
    ]);
  });
});

describe('拼图', () => {
  const input = {
    domainCounts: [
      { domain: 'geo', n: 5 },
      { domain: 'reading', n: 3 },
      { domain: 'finance', n: 2 },
    ],
    entities: [
      { id: 'q', name: '泉州', type: 'place' },
      { id: 'b', name: '纳瓦尔宝典', type: 'book' },
      { id: 't', name: '专注力', type: 'topic' },
      { id: 'lonely', name: '孤点', type: 'place' },
    ],
    entityDomains: [
      { entity_id: 'q', domain: 'geo', n: 4 },
      { entity_id: 'q', domain: 'reading', n: 1 },
      { entity_id: 'b', domain: 'reading', n: 3 },
    ],
    entityLinks: [
      { from_id: 'q', to_id: 'b', weight: 1 },
      { from_id: 'b', to_id: 'q', weight: 1 },
    ],
    journals: [
      { id: 'j1', created_at: '2026-11-18T10:00:00' },
      { id: 'j2', created_at: '2026-11-17T10:00:00' },
    ],
    journalLinks: [
      { journal_id: 'j1', entity_id: 't' },
      { journal_id: 'j1', entity_id: 'q' },
    ],
  };

  it('板块、实体、日记三种节点；孤点和没连线的日记不画', () => {
    const g = buildGraph(input);
    const ids = g.nodes.map((n) => n.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        hubId('geo'),
        hubId('reading'),
        hubId('finance'),
        'q',
        'b',
        't',
        journalNodeId('j1'),
      ]),
    );
    expect(ids).not.toContain('lonely');
    expect(ids).not.toContain(journalNodeId('j2'));
  });

  it('实体点了去它出现最多的板块', () => {
    const g = buildGraph(input);
    expect(g.nodes.find((n) => n.id === 'q')?.href).toBe(DOMAIN_ROUTE.geo);
    expect(g.nodes.find((n) => n.id === 'b')?.href).toBe(DOMAIN_ROUTE.reading);
    expect(g.nodes.find((n) => n.id === hubId('geo'))?.href).toBe('/journey?tab=cities');
  });

  it('关键词没有板块 —— href 为空，由页面去筛日记', () => {
    const g = buildGraph(input);
    expect(g.nodes.find((n) => n.id === 't')?.href).toBeNull();
  });

  it('双向的实体关系只画一条', () => {
    const g = buildGraph(input);
    const qb = g.links.filter(
      (l) => (l.source === 'q' && l.target === 'b') || (l.source === 'b' && l.target === 'q'),
    );
    expect(qb).toHaveLength(1);
  });

  it('没有实体的板块挂到最大的板块上，不会飘在画面外', () => {
    const g = buildGraph(input);
    expect(g.links.some((l) => l.source === hubId('finance') && l.target.startsWith('d:'))).toBe(
      true,
    );
  });

  it('邻居包括自己', () => {
    const g = buildGraph(input);
    expect([...neighborsOf(g, 'q')].sort()).toEqual(['b', 'd:geo', 'd:reading', 'j:j1', 'q'].sort());
  });
});

describe('布局与投影', () => {
  it('同样的数据每次初始位置一样', () => {
    const a = createSim([{ id: 'x' }, { id: 'y' }], []);
    const b = createSim([{ id: 'x' }, { id: 'y' }], []);
    expect(a.nodes[0].x).toBe(b.nodes[0].x);
  });

  it('有边的两点被拉近，没边的被推开', () => {
    const sim = createSim(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [{ source: 'a', target: 'b', length: 20, strength: 0.1 }],
    );
    warmUp(sim, 300);
    const d = (i: number, j: number) =>
      Math.hypot(
        sim.nodes[i].x - sim.nodes[j].x,
        sim.nodes[i].y - sim.nodes[j].y,
        sim.nodes[i].z - sim.nodes[j].z,
      );
    expect(d(0, 1)).toBeLessThan(d(0, 2));
  });

  it('会冷却下来，最后 step 返回 false', () => {
    const sim = createSim([{ id: 'a' }, { id: 'b' }], []);
    let ticks = 0;
    while (step(sim) && ticks < 2000) ticks++;
    expect(ticks).toBeLessThan(2000);
  });

  it('近大远小', () => {
    const cam = { yaw: 0, pitch: 0, distance: 300 };
    const near = project({ x: 10, y: 0, z: -100 }, cam, 0, 0, 300);
    const far = project({ x: 10, y: 0, z: 100 }, cam, 0, 0, 300);
    expect(near.scale).toBeGreaterThan(far.scale);
    expect(near.depth).toBeLessThan(far.depth);
  });

  it('extent 是离原点最远的距离', () => {
    const sim = createSim([{ id: 'a' }], []);
    sim.nodes[0].x = 30;
    sim.nodes[0].y = 40;
    sim.nodes[0].z = 0;
    expect(extent(sim)).toBeCloseTo(50);
  });
});

/* ── 数据库 ─────────────────────────────────────────────────────── */

let db: PgliteDbClient;
let userId: string;
let seq = 0;

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  seq += 1;
  const rows = await db.query<{ id: string }>(
    'insert into app_user (email) values ($1) returning id',
    [`graph${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('日记落库', () => {
  it('写入时连上已有实体，[[新词]] 建成关键词', async () => {
    await upsertEntity(db, { userId, type: 'place', name: '泉州' });
    const { links } = await addJournal(db, { userId, body: '在泉州想到 [[专注力]]' });
    expect(links).toBe(2);

    const [j] = await listJournal(db, { userId });
    expect(j.links.map((l) => `${l.type}:${l.name}`).sort()).toEqual(
      ['place:泉州', 'topic:专注力'].sort(),
    );
  });

  it('按实体筛日记', async () => {
    await upsertEntity(db, { userId, type: 'place', name: '泉州' });
    await addJournal(db, { userId, body: '泉州的海' });
    await addJournal(db, { userId, body: '别的事' });
    const target = (await listJournal(db, { userId })).find((x) => x.links.length > 0)!;
    const only = await listJournal(db, { userId, entityId: target.links[0].id });
    expect(only).toHaveLength(1);
    expect(only[0].body).toBe('泉州的海');
  });

  it('改写正文会重新连', async () => {
    const { id } = await addJournal(db, { userId, body: '[[甲]]' });
    await updateJournal(db, { userId, id, body: '[[乙]]' });
    const [j] = await listJournal(db, { userId });
    expect(j.links.map((l) => l.name)).toEqual(['乙']);
  });

  it('删日记时，只被它提到的关键词一起清掉；记录里的实体不动', async () => {
    await upsertEntity(db, { userId, type: 'place', name: '泉州' });
    const { id } = await addJournal(db, { userId, body: '泉州 [[只此一次]]' });
    await deleteJournal(db, { userId, id });
    const left = await db.query<{ name: string }>('select name from entity where user_id = $1', [
      userId,
    ]);
    expect(left.map((r) => r.name)).toEqual(['泉州']);
  });

  it('日记进关系网', async () => {
    await addJournal(db, { userId, body: '想到 [[专注力]]' });
    const g = buildGraph(await loadGraphInput(db, { userId }));
    expect(g.nodes.some((n) => n.label === '专注力' && n.type === 'topic')).toBe(true);
    expect(g.nodes.some((n) => n.kind === 'journal')).toBe(true);
  });
});
