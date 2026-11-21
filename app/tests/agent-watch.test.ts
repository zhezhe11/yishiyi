/**
 * 跟踪清单：命令识别 + 新增/无进展的判定。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  addWatchTopic,
  listWatchTopics,
  recordWatchHits,
  removeWatchTopic,
  watchUrls,
} from '@/lib/db/watch';
import { watchAction } from '@/lib/agent/watch';

describe('watchAction', () => {
  it('识别加入跟踪', () => {
    expect(watchAction('跟踪：AI 编程工具')).toBe('add');
    expect(watchAction('关注 Rust 生态')).toBe('add');
  });

  it('识别检查跟踪', () => {
    expect(watchAction('看看跟踪的')).toBe('check');
    expect(watchAction('检查一下跟踪清单')).toBe('check');
  });

  it('识别取消', () => {
    expect(watchAction('取消跟踪：AI 编程工具')).toBe('remove');
  });

  it('普通问题不算命令', () => {
    expect(watchAction('最近有什么新闻？')).toBeNull();
  });
});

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
    [`watch${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('跟踪表', () => {
  it('同一个主题不会重复加入', async () => {
    await addWatchTopic(db, { userId, topic: 'AI 编程工具' });
    await addWatchTopic(db, { userId, topic: 'AI 编程工具' });
    const list = await listWatchTopics(db, userId);
    expect(list).toHaveLength(1);
    expect(list[0].topic).toBe('AI 编程工具');
  });

  it('第一次见的链接算新增，第二次不算', async () => {
    const topic = await addWatchTopic(db, { userId, topic: 'Rust 生态' });
    const hits = [
      { url: 'https://a.com/1', title: 'A' },
      { url: 'https://a.com/2', title: 'B' },
    ];

    const seen1 = await watchUrls(db, topic.id);
    const fresh1 = await recordWatchHits(db, { userId, topicId: topic.id, hits, seen: seen1 });
    expect(fresh1).toHaveLength(2);

    const seen2 = await watchUrls(db, topic.id);
    const fresh2 = await recordWatchHits(db, { userId, topicId: topic.id, hits, seen: seen2 });
    expect(fresh2).toHaveLength(0);
    expect(seen2.size).toBe(2);
  });

  it('取消跟踪会连同命中一起删掉', async () => {
    const topic = await addWatchTopic(db, { userId, topic: '向量数据库' });
    await recordWatchHits(db, {
      userId,
      topicId: topic.id,
      hits: [{ url: 'https://x.com/1', title: 'X' }],
      seen: new Set(),
    });

    expect(await removeWatchTopic(db, { userId, topic: '向量数据库' })).toBe(true);
    const left = await db.query<{ n: string }>(
      'select count(*)::text as n from watch_hit where topic_id = $1',
      [topic.id],
    );
    expect(Number(left[0].n)).toBe(0);
  });
});
