/**
 * 版面的存取。
 *
 * 关键是「同一天两层都存在时，技能版优先」—— 双层架构全靠这条规则。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  deleteEdition,
  getEdition,
  listEditions,
  saveEdition,
} from '@/lib/db/editions';
import type { Edition } from '@/lib/digest/edition';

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
    [`edition${seq}@example.com`],
  );
  userId = rows[0].id;
});

function makeEdition(date: string, kept = 3): Edition {
  return {
    date,
    weekday: '周六',
    issue: '第 001 期',
    stats: { raw: 50, kept, verified: 2, sources: 4, note: '' },
    headline: null,
    columns: [
      {
        title: '政策',
        items: [
          {
            id: 'a',
            title: '一条',
            url: 'https://a.com',
            source: 'A',
            time: '2026-11-07',
            level: 'A',
            verdict: '已证实',
            confidence: '高',
            priority: 'P0',
            R: 3,
            I: 3,
            U: 3,
            summary: '',
            impact: '',
          },
        ],
      },
    ],
    assessment: null,
    predictions: [],
    footer: '',
  };
}

describe('版面存取', () => {
  it('存进去能读回来', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07'), source: 'skill' });
    const got = await getEdition(db, { userId, date: '2026-11-07' });
    expect(got?.source).toBe('skill');
    expect(got?.edition.columns[0].title).toBe('政策');
  });

  it('同一天同一层再存是覆盖', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07', 3), source: 'skill' });
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07', 9), source: 'skill' });
    const got = await getEdition(db, { userId, date: '2026-11-07' });
    expect(got?.edition.stats.kept).toBe(9);
  });

  it('技能版优先于快报版', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07', 5), source: 'quick' });
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07', 12), source: 'skill' });
    const got = await getEdition(db, { userId, date: '2026-11-07' });
    expect(got?.source).toBe('skill');
    expect(got?.edition.stats.kept).toBe(12);
  });

  it('只有快报时也能读到', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-08', 4), source: 'quick' });
    const got = await getEdition(db, { userId, date: '2026-11-08' });
    expect(got?.source).toBe('quick');
  });

  it('没有那一天就是 null', async () => {
    expect(await getEdition(db, { userId, date: '2020-01-01' })).toBeNull();
  });

  it('往期列表新到旧，带条数', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-05', 2), source: 'skill' });
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07', 7), source: 'skill' });
    const list = await listEditions(db, { userId });
    expect(list.map((e) => e.date)).toEqual(['2026-11-07', '2026-11-05']);
    expect(list[0].kept).toBe(7);
  });

  it('删除', async () => {
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07'), source: 'skill' });
    await deleteEdition(db, { userId, date: '2026-11-07' });
    expect(await getEdition(db, { userId, date: '2026-11-07' })).toBeNull();
  });

  it('不同用户互不影响', async () => {
    const other = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-edition@example.com') returning id",
    );
    await saveEdition(db, { userId, edition: makeEdition('2026-11-07'), source: 'skill' });
    expect(await getEdition(db, { userId: other[0].id, date: '2026-11-07' })).toBeNull();
  });
});
