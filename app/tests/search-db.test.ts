/**
 * 搜索配置与「AI 检索」伪订阅源。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  clearSearchConfig,
  getSearchConfig,
  saveSearchConfig,
} from '@/lib/db/search-config';
import { addInterest, saveItems } from '@/lib/db/feeds';
import { ensureSearchFeed } from '@/lib/digest/web';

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
    [`search${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('搜索配置', () => {
  it('没配过是 null', async () => {
    expect(await getSearchConfig(db, userId)).toBeNull();
  });

  it('存下来能读回', async () => {
    await saveSearchConfig(db, {
      userId,
      provider: 'brave',
      apiKeyEnc: 'enc:xxx',
      maxResults: 7,
    });
    const cfg = await getSearchConfig(db, userId);
    expect(cfg?.provider).toBe('brave');
    expect(cfg?.api_key_enc).toBe('enc:xxx');
    expect(cfg?.max_results).toBe(7);
  });

  it('再存是覆盖，不是新增', async () => {
    await saveSearchConfig(db, { userId, provider: 'tavily', apiKeyEnc: 'a', maxResults: 5 });
    await saveSearchConfig(db, { userId, provider: 'serper', apiKeyEnc: 'b', maxResults: 3 });
    const cfg = await getSearchConfig(db, userId);
    expect(cfg?.provider).toBe('serper');
    expect(cfg?.max_results).toBe(3);
  });

  it('清除后回到 null', async () => {
    await saveSearchConfig(db, { userId, provider: 'tavily', apiKeyEnc: 'a', maxResults: 5 });
    await clearSearchConfig(db, userId);
    expect(await getSearchConfig(db, userId)).toBeNull();
  });

  it('不同用户互不影响', async () => {
    const other = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-search@example.com') returning id",
    );
    await saveSearchConfig(db, { userId, provider: 'brave', apiKeyEnc: 'mine', maxResults: 5 });
    expect(await getSearchConfig(db, other[0].id)).toBeNull();
  });
});

describe('AI 检索伪订阅源', () => {
  it('一个领域只建一个，第二次复用', async () => {
    const { id: interestId } = await addInterest(db, { userId, name: 'Rust' });

    const first = await ensureSearchFeed(db, {
      userId,
      interestId,
      interestName: 'Rust',
    });
    const second = await ensureSearchFeed(db, {
      userId,
      interestId,
      interestName: 'Rust',
    });

    expect(second).toBe(first);
    const rows = await db.query<{ kind: string; url: string; title: string }>(
      'select kind, url, title from feed where id = $1',
      [first],
    );
    expect(rows[0].kind).toBe('search');
    expect(rows[0].url).toBe(`search://${interestId}`);
    expect(rows[0].title).toContain('AI 检索');
  });

  it('搜到的条目挂在它下面，并按链接去重', async () => {
    const { id: interestId } = await addInterest(db, { userId, name: 'Rust' });
    const feedId = await ensureSearchFeed(db, { userId, interestId, interestName: 'Rust' });

    const items = [
      { title: 'A', link: 'https://a.com/1', guid: 'https://a.com/1', summary: '', author: null, publishedAt: null },
      { title: 'B', link: 'https://a.com/2', guid: 'https://a.com/2', summary: '', author: null, publishedAt: null },
    ];
    expect(await saveItems(db, { userId, feedId, items })).toBe(2);
    // 同样的结果再存一次，不新增
    expect(await saveItems(db, { userId, feedId, items })).toBe(0);

    const rows = await db.query<{ n: string }>(
      'select count(*)::text as n from feed_item where feed_id = $1',
      [feedId],
    );
    expect(Number(rows[0].n)).toBe(2);
  });

  it('删领域时检索源跟着删', async () => {
    const { id: interestId } = await addInterest(db, { userId, name: 'Rust' });
    const feedId = await ensureSearchFeed(db, { userId, interestId, interestName: 'Rust' });

    await db.query('delete from interest where id = $1', [interestId]);

    const rows = await db.query<{ id: string }>('select id from feed where id = $1', [feedId]);
    expect(rows).toHaveLength(0);
  });
});
