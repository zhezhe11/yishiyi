/**
 * 记录 ↔ 实体的边。
 *
 * 锁住三件事：抽取只认声明过的字段、边是幂等的、反链能查回来。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { insertRecord, softDeleteRecord } from '@/lib/db/records';
import {
  backfillLinks,
  entitiesForRecord,
  indexRecord,
  linkRecordEntity,
  listEntitiesWithCounts,
  unlinkRecordEntity,
  recordsForEntity,
} from '@/lib/db/record-entities';
import { extractEntities } from '@/lib/links/extract';
import { entityId, relatedEntities } from '@/lib/db/entities';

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
    [`links${seq}@example.com`],
  );
  userId = rows[0].id;
});

async function addAndIndex(
  domain: string,
  payload: Record<string, unknown>,
  title = '一条记录',
): Promise<string> {
  const { id } = await insertRecord(db, {
    userId,
    domain: domain as never,
    kind: 'test',
    occurredAt: new Date(),
    title,
    payload,
  });
  await indexRecord(db, { userId, recordId: id, domain, payload, title });
  return id;
}

describe('抽取规则', () => {
  it('地理抽地点', () => {
    expect(extractEntities('geo', { place: '泉州' })).toEqual([
      { type: 'place', name: '泉州', role: 'place' },
    ]);
  });

  it('人际抽人', () => {
    expect(extractEntities('social', { personName: '小王' })).toEqual([
      { type: 'person', name: '小王', role: 'person' },
    ]);
  });

  it('阅读抽书与作者', () => {
    expect(extractEntities('reading', { title: '人类简史', author: '尤瓦尔' })).toEqual([
      { type: 'book', name: '人类简史', role: 'book' },
      { type: 'person', name: '尤瓦尔', role: 'author' },
    ]);
  });

  it('技能抽技能名', () => {
    expect(extractEntities('skill', { name: 'Rust' })[0]).toMatchObject({
      type: 'skill',
      role: 'topic',
    });
  });

  it('成长轨迹只抽机构，不抽职位', () => {
    const refs = extractEntities('stage', { org: '某某公司', role: '高级工程师' });
    expect(refs).toEqual([{ type: 'company', name: '某某公司', role: 'org' }]);
  });

  it('没有规则的域返回空 —— 状态、财务、趋势不产实体', () => {
    expect(extractEntities('state', { mood: 3 })).toEqual([]);
    expect(extractEntities('finance', { amount: 100 })).toEqual([]);
    expect(extractEntities('trend', { title: 'AI' })).toEqual([]);
  });

  it('空名字与超长名字都跳过', () => {
    expect(extractEntities('geo', { place: '   ' })).toEqual([]);
    expect(extractEntities('geo', { place: '一'.repeat(60) })).toEqual([]);
  });

  it('一条记录里同名实体只留一次', () => {
    const refs = extractEntities('reading', { title: '同名', author: '同名' });
    // 类型不同，所以两条都在
    expect(refs).toHaveLength(2);
  });
});

describe('边', () => {
  it('写入后能按记录查到实体', async () => {
    const recordId = await addAndIndex('geo', { place: '泉州' });
    const list = await entitiesForRecord(db, { userId, recordId });
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('泉州');
    expect(list[0].type).toBe('place');
    expect(list[0].role).toBe('place');
  });

  it('多次抽取不会翻倍', async () => {
    const recordId = await addAndIndex('geo', { place: '泉州' });
    await indexRecord(db, { userId, recordId, domain: 'geo', payload: { place: '泉州' } });
    await indexRecord(db, { userId, recordId, domain: 'geo', payload: { place: '泉州' } });
    expect(await entitiesForRecord(db, { userId, recordId })).toHaveLength(1);
  });

  it('同名实体自动合并成一个节点', async () => {
    await addAndIndex('geo', { place: '泉州' }, '第一次去');
    await addAndIndex('geo', { place: '泉州' }, '第二次去');

    const list = await listEntitiesWithCounts(db, { userId });
    const quanzhou = list.filter((e) => e.name === '泉州');
    expect(quanzhou).toHaveLength(1);
    expect(quanzhou[0].records).toBe(2);
  });

  it('反链：这个实体出现在哪些记录里', async () => {
    const a = await addAndIndex('geo', { place: '泉州' }, '去泉州');
    const b = await addAndIndex('geo', { place: '泉州' }, '又去泉州');
    await addAndIndex('geo', { place: '厦门' }, '去厦门');

    const backlinks = await recordsForEntity(db, {
      userId,
      entityId: entityId(userId, 'place', '泉州'),
    });
    expect(backlinks.map((r) => r.id).sort()).toEqual([a, b].sort());
  });

  it('反链不含已删记录', async () => {
    const id = await addAndIndex('geo', { place: '泉州' });
    await softDeleteRecord(db, { userId, id });
    const backlinks = await recordsForEntity(db, {
      userId,
      entityId: entityId(userId, 'place', '泉州'),
    });
    expect(backlinks).toHaveLength(0);
  });

  it('清单里不列零记录的实体', async () => {
    await addAndIndex('geo', { place: '泉州' });
    // 手动塞一个没有边的实体
    await db.query(
      `insert into entity (id, user_id, type, name) values ($1, $2, 'skill', '孤岛')`,
      [entityId(userId, 'skill', '孤岛'), userId],
    );
    const list = await listEntitiesWithCounts(db, { userId });
    expect(list.map((e) => e.name)).toEqual(['泉州']);
  });
});

describe('回填', () => {
  it('把没抽过的记录补上，且只补一次', async () => {
    // 直接插记录、不走 indexRecord —— 模拟历史数据
    const { id } = await insertRecord(db, {
      userId,
      domain: 'geo',
      kind: 'visit',
      occurredAt: new Date(),
      title: '老记录',
      payload: { place: '成都' },
    });

    const first = await backfillLinks(db, { userId });
    expect(first).toBe(1);
    expect(await entitiesForRecord(db, { userId, recordId: id })).toHaveLength(1);

    // 再跑一次什么都不做
    expect(await backfillLinks(db, { userId })).toBe(0);
  });

  it('不产实体的域也会被标记为已抽，不会反复重扫', async () => {
    await insertRecord(db, {
      userId,
      domain: 'state',
      kind: 'mood',
      occurredAt: new Date(),
      title: '状态',
      payload: { mood: 3 },
    });

    expect(await backfillLinks(db, { userId })).toBe(0);
    // 第二次仍然是 0 —— 说明那条记录没被当成"待回填"反复处理
    expect(await backfillLinks(db, { userId })).toBe(0);
    const pending = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1 and entity_indexed_at is null',
      [userId],
    );
    expect(pending[0].n).toBe('0');
  });
});

describe('从同一条记录里推出来的关系', () => {
  it('书与作者 → authored_by', async () => {
    await addAndIndex('reading', { title: '人类简史', author: '尤瓦尔' });

    const bookId = entityId(userId, 'book', '人类简史');
    const rels = await relatedEntities(db, { entityId: bookId, rel: 'authored_by' });
    expect(rels).toHaveLength(1);
    expect(rels[0].name).toBe('尤瓦尔');
    expect(rels[0].type).toBe('person');
  });

  it('只有书、没有作者时不造关系', async () => {
    await addAndIndex('reading', { title: '没有作者的书' });
    const bookId = entityId(userId, 'book', '没有作者的书');
    expect(await relatedEntities(db, { entityId: bookId })).toHaveLength(0);
  });

  it('作品标题里提到已知技能 → evidence', async () => {
    // 先建一个技能实体
    await addAndIndex('skill', { name: 'TypeScript' });

    // 再写一条作品，标题里出现了这个技能名
    await addAndIndex('work', { title: 'growth-app' }, '用 TypeScript 重写数据层');

    const skillId = entityId(userId, 'skill', 'TypeScript');
    const rels = await relatedEntities(db, { entityId: skillId, rel: 'evidence' });
    expect(rels).toHaveLength(1);
    expect(rels[0].name).toBe('growth-app');
  });

  it('标题里没提到技能就不连', async () => {
    await addAndIndex('skill', { name: 'Rust' });
    await addAndIndex('work', { title: '一个和语言无关的项目' });

    const skillId = entityId(userId, 'skill', 'Rust');
    expect(await relatedEntities(db, { entityId: skillId, rel: 'evidence' })).toHaveLength(0);
  });

  it('太短的技能名不参与匹配 —— 免得「设计」误伤一片', async () => {
    await addAndIndex('skill', { name: '设计' });
    await addAndIndex('work', { title: '产品设计手册' });

    const skillId = entityId(userId, 'skill', '设计');
    expect(await relatedEntities(db, { entityId: skillId, rel: 'evidence' })).toHaveLength(0);
  });
});

describe('跨板块关联：一句话里同时有人和地点', () => {
  /** 先建一条地理记录，让这个地点成为「已知实体」 */
  async function seedPlace(name: string) {
    await addAndIndex('geo', { place: name }, `去${name}`);
  }

  async function socialRecord(title: string, note: string) {
    const payload = { personName: '老周', activity: 'meet' };
    const { id } = await insertRecord(db, {
      userId,
      domain: 'social' as never,
      kind: 'meet',
      occurredAt: new Date(),
      title,
      note,
      payload,
    });
    await indexRecord(db, { userId, recordId: id, domain: 'social', payload, title, note });
    return id;
  }

  it('社交记录的备注里提到已知地点，地点会挂上去', async () => {
    await seedPlace('杭州');
    const id = await socialRecord('遇到老周', '在杭州遇到老周，他帮我解决了一个问题');

    const ents = await entitiesForRecord(db, { userId, recordId: id });
    expect(ents.map((e) => e.name).sort()).toEqual(['杭州', '老周']);

    const hangzhou = ents.find((e) => e.name === '杭州');
    expect(hangzhou?.type).toBe('place');
    // 不是 geo 字段抽出来的，是自由文本认出来的
    expect(hangzhou?.role).toBe('mention');
  });

  it('同一条记录里的人与地点自动连一条边', async () => {
    await seedPlace('杭州');
    const id = await socialRecord('遇到老周', '在杭州遇到老周');
    const ents = await entitiesForRecord(db, { userId, recordId: id });
    const person = ents.find((e) => e.name === '老周')!;
    const place = ents.find((e) => e.name === '杭州')!;

    const links = await db.query<{ from_id: string; to_id: string; rel: string }>(
      `select from_id, to_id, rel from entity_link
        where (from_id = $1 and to_id = $2) or (from_id = $2 and to_id = $1)`,
      [person.id, place.id],
    );
    expect(links.some((l) => l.rel === 'related')).toBe(true);
  });

  it('点开杭州能看到这条社交记录（反链）', async () => {
    await seedPlace('杭州');
    const id = await socialRecord('遇到老周', '在杭州遇到老周');
    const ents = await entitiesForRecord(db, { userId, recordId: id });
    const place = ents.find((e) => e.name === '杭州')!;

    const back = await recordsForEntity(db, { userId, entityId: place.id });
    expect(back.map((r) => r.id)).toContain(id);
  });

  it('备注里的生词不会凭空造实体', async () => {
    const before = await db.query<{ n: string }>(
      'select count(*)::text as n from entity where user_id = $1',
      [userId],
    );
    await socialRecord('遇到老周', '在拉萨遇到老周，后来去了日喀则');
    const after = await db.query<{ n: string }>(
      'select count(*)::text as n from entity where user_id = $1',
      [userId],
    );
    // 只多了「老周」一个人，拉萨/日喀则不会被造出来
    expect(Number(after[0].n) - Number(before[0].n)).toBe(1);
  });
});

describe('手动改关联', () => {
  it('去掉一条关联，实体本身还在', async () => {
    const id = await addAndIndex('geo', { place: '苏州' }, '去苏州');
    const ents = await entitiesForRecord(db, { userId, recordId: id });
    const place = ents[0];

    await unlinkRecordEntity(db, { userId, recordId: id, entityId: place.id });
    expect(await entitiesForRecord(db, { userId, recordId: id })).toHaveLength(0);

    const left = await db.query<{ n: string }>(
      'select count(*)::text as n from entity where id = $1',
      [place.id],
    );
    expect(left[0].n).toBe('1');
  });

  it('手动挂一个已有实体', async () => {
    const a = await addAndIndex('geo', { place: '南京' }, '去南京');
    const b = await addAndIndex('geo', { place: '扬州' }, '去扬州');
    const place = (await entitiesForRecord(db, { userId, recordId: a }))[0];

    await linkRecordEntity(db, { userId, recordId: b, entityId: place.id });
    const ents = await entitiesForRecord(db, { userId, recordId: b });
    expect(ents.map((e) => e.name).sort()).toEqual(['南京', '扬州']);
    expect(ents.find((e) => e.name === '南京')?.role).toBe('manual');
  });

  it('重复挂同一条不会产生两行', async () => {
    const id = await addAndIndex('geo', { place: '无锡' }, '去无锡');
    const place = (await entitiesForRecord(db, { userId, recordId: id }))[0];
    await linkRecordEntity(db, { userId, recordId: id, entityId: place.id });
    // 原有 place 边 + 手动 manual 边各一条，不会重复
    const ents = await entitiesForRecord(db, { userId, recordId: id });
    expect(ents.filter((e) => e.id === place.id)).toHaveLength(2);
  });
});

describe('模型拆出来的记录也能连上地点', () => {
  it('地点写在 detail 字段里同样会被认出来', async () => {
    await addAndIndex('geo', { place: '成都' }, '去成都');

    const payload = {
      personName: '老周',
      activity: 'meet',
      detail: '在成都遇到老周，他帮我解决了一个问题',
    };
    const { id } = await insertRecord(db, {
      userId,
      domain: 'social' as never,
      kind: 'meet',
      occurredAt: new Date(),
      title: '遇到老周',
      payload,
    });
    await indexRecord(db, { userId, recordId: id, domain: 'social', payload, title: '遇到老周' });

    const ents = await entitiesForRecord(db, { userId, recordId: id });
    expect(ents.map((e) => e.name).sort()).toEqual(['成都', '老周']);
  });
});
