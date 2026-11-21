/**
 * 搜索配置的读写。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  clearSearchConfig,
  getSearchConfig,
  saveSearchConfig,
} from '@/lib/db/search-config';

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
