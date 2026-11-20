/**
 * 旅程照片、书本笔记、思维导图。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  addPhoto,
  countPhotos,
  coverPhotos,
  deletePhoto,
  listPhotos,
} from '@/lib/db/photos';
import {
  addNote,
  bookExtras,
  deleteNote,
  createBookMap,
  deleteBookMap,
  listBookMaps,
  renameBookMap,
  listNotes,
  saveBookMap,
} from '@/lib/db/book-notes';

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
    [`media${seq}@example.com`],
  );
  userId = rows[0].id;
});

async function newRecord(uid = userId, place = '泉州'): Promise<string> {
  const rows = await db.query<{ id: string }>(
    `insert into record (user_id, domain, kind, occurred_at, payload)
     values ($1, 'geo', 'visit', now(), $2::jsonb) returning id`,
    [uid, JSON.stringify({ place })],
  );
  return rows[0].id;
}

const PNG = 'data:image/jpeg;base64,/9j/AAAA';

describe('旅程照片', () => {
  it('加进去能读回来', async () => {
    const recordId = await newRecord();
    await addPhoto(db, {
      userId,
      recordId,
      name: '西街.jpg',
      mime: 'image/jpeg',
      data: PNG,
      width: 1600,
      height: 900,
      bytes: 1234,
    });

    const rows = await listPhotos(db, { userId, recordId });
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('西街.jpg');
    expect(rows[0].data).toBe(PNG);
    expect(rows[0].width).toBe(1600);
  });

  it('按记录分组计数', async () => {
    const a = await newRecord(userId, '泉州');
    const b = await newRecord(userId, '厦门');
    await addPhoto(db, { userId, recordId: a, name: '1', mime: 'image/jpeg', data: PNG });
    await addPhoto(db, { userId, recordId: a, name: '2', mime: 'image/jpeg', data: PNG });
    await addPhoto(db, { userId, recordId: b, name: '3', mime: 'image/jpeg', data: PNG });

    const counts = await countPhotos(db, { userId });
    expect(counts.get(a)).toBe(2);
    expect(counts.get(b)).toBe(1);
  });

  it('删除后不再出现', async () => {
    const recordId = await newRecord();
    const { id } = await addPhoto(db, {
      userId,
      recordId,
      name: '删掉我',
      mime: 'image/jpeg',
      data: PNG,
    });

    await deletePhoto(db, { userId, id });
    expect(await listPhotos(db, { userId, recordId })).toHaveLength(0);
  });

  it('删不掉别人的照片', async () => {
    const recordId = await newRecord();
    const { id } = await addPhoto(db, {
      userId,
      recordId,
      name: '留着',
      mime: 'image/jpeg',
      data: PNG,
    });

    const rows = await db.query<{ id: string }>(
      "insert into app_user (email) values ('other-media@example.com') returning id",
    );
    await deletePhoto(db, { userId: rows[0].id, id });
    expect(await listPhotos(db, { userId, recordId })).toHaveLength(1);
  });

  it('记录删了照片跟着走', async () => {
    const recordId = await newRecord();
    await addPhoto(db, {
      userId,
      recordId,
      name: '级联',
      mime: 'image/jpeg',
      data: PNG,
    });
    await db.query('delete from record where id = $1', [recordId]);
    expect((await countPhotos(db, { userId })).size).toBe(0);
  });
});

describe('封面缩略图', () => {
  const THUMB = 'data:image/jpeg;base64,/9j/THUMB';

  it('有缩略图就返回缩略图，不是原图', async () => {
    const recordId = await newRecord();
    await addPhoto(db, {
      userId,
      recordId,
      name: 'a.jpg',
      mime: 'image/jpeg',
      data: PNG,
      thumb: THUMB,
    });

    const covers = await coverPhotos(db, { userId });
    expect(covers.get(recordId)?.[0].data).toBe(THUMB);
  });

  it('老数据没缩略图时退回原图', async () => {
    const recordId = await newRecord();
    await addPhoto(db, {
      userId,
      recordId,
      name: 'old.jpg',
      mime: 'image/jpeg',
      data: PNG,
    });

    const covers = await coverPhotos(db, { userId });
    expect(covers.get(recordId)?.[0].data).toBe(PNG);
  });

  it('每条记录最多取 N 张', async () => {
    const recordId = await newRecord();
    for (let i = 0; i < 5; i += 1) {
      await addPhoto(db, {
        userId,
        recordId,
        name: `${i}.jpg`,
        mime: 'image/jpeg',
        data: PNG,
        thumb: THUMB,
      });
    }

    const covers = await coverPhotos(db, { userId, perRecord: 3 });
    expect(covers.get(recordId)).toHaveLength(3);
  });

  it('按记录分组，不串味', async () => {
    const a = await newRecord(userId, '泉州');
    const b = await newRecord(userId, '厦门');
    await addPhoto(db, { userId, recordId: a, name: 'a', mime: 'image/jpeg', data: PNG, thumb: THUMB });
    await addPhoto(db, { userId, recordId: b, name: 'b', mime: 'image/jpeg', data: PNG, thumb: THUMB });

    const covers = await coverPhotos(db, { userId });
    expect(covers.get(a)).toHaveLength(1);
    expect(covers.get(b)).toHaveLength(1);
  });
});

describe('笔记挂到导图节点', () => {
  const key = '原则::瑞·达利欧';

  it('带节点名写入，读回来还在', async () => {
    await addNote(db, { userId, bookKey: key, body: '痛苦 + 反思 = 进步', nodeName: '五步流程' });
    const [n] = await listNotes(db, { userId, bookKey: key });
    expect(n.node_name).toBe('五步流程');
  });

  it('不挂节点就是 null', async () => {
    await addNote(db, { userId, bookKey: key, body: '随便记一条' });
    const [n] = await listNotes(db, { userId, bookKey: key });
    expect(n.node_name).toBeNull();
  });

  it('同一节点下可以有多条笔记', async () => {
    await addNote(db, { userId, bookKey: key, body: 'A', nodeName: '第一部分' });
    await addNote(db, { userId, bookKey: key, body: 'B', nodeName: '第一部分' });
    const rows = await listNotes(db, { userId, bookKey: key });
    expect(rows.filter((n) => n.node_name === '第一部分')).toHaveLength(2);
  });
});

describe('书本笔记', () => {
  const key = '深度工作::卡尔·纽波特';

  it('加笔记并读回', async () => {
    await addNote(db, { userId, bookKey: key, body: '  专注是一种可训练的能力  ' });
    const rows = await listNotes(db, { userId, bookKey: key });
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe('专注是一种可训练的能力');
  });

  it('空笔记不落库', async () => {
    await expect(addNote(db, { userId, bookKey: key, body: '   ' })).rejects.toThrow(
      '笔记不能为空',
    );
    expect(await listNotes(db, { userId, bookKey: key })).toHaveLength(0);
  });

  it('按时间倒序', async () => {
    await addNote(db, { userId, bookKey: key, body: '第一条' });
    await new Promise((r) => setTimeout(r, 5));
    await addNote(db, { userId, bookKey: key, body: '第二条' });
    const rows = await listNotes(db, { userId, bookKey: key });
    expect(rows[0].body).toBe('第二条');
  });

  it('不同书互不干扰', async () => {
    await addNote(db, { userId, bookKey: key, body: 'A' });
    await addNote(db, { userId, bookKey: '人类简史::尤瓦尔', body: 'B' });
    expect(await listNotes(db, { userId, bookKey: key })).toHaveLength(1);
  });

  it('删除笔记', async () => {
    const { id } = await addNote(db, { userId, bookKey: key, body: '删掉' });
    await deleteNote(db, { userId, id });
    expect(await listNotes(db, { userId, bookKey: key })).toHaveLength(0);
  });

  it('书架角标：笔记数与有没有导图', async () => {
    await addNote(db, { userId, bookKey: key, body: '一条' });
    await createBookMap(db, { userId, bookKey: key, title: '主线', root: { name: '深度工作' } });
    await addNote(db, { userId, bookKey: '另一本::某人', body: '两条中的一条' });
    await addNote(db, { userId, bookKey: '另一本::某人', body: '两条中的第二条' });

    const extras = await bookExtras(db, { userId });
    expect(extras.get(key)).toEqual({ notes: 1, hasMap: true });
    expect(extras.get('另一本::某人')).toEqual({ notes: 2, hasMap: false });
  });
});

describe('思维导图', () => {
  const key = '深度工作::卡尔·纽波特';

  it('没建过时列表为空', async () => {
    expect(await listBookMaps(db, { userId, bookKey: key })).toEqual([]);
  });

  it('一本书可以有多张导图', async () => {
    const a = await createBookMap(db, {
      userId,
      bookKey: key,
      title: '主线',
      root: { name: '深度工作', children: [{ name: '专注' }] },
    });
    const b = await createBookMap(db, {
      userId,
      bookKey: key,
      title: '人物关系',
      root: { name: '纽波特' },
    });

    const maps = await listBookMaps(db, { userId, bookKey: key });
    expect(maps.map((m) => m.title)).toEqual(['主线', '人物关系']);
    expect(maps.map((m) => m.id)).toEqual([a.id, b.id]);
  });

  it('改一张不影响另一张', async () => {
    const a = await createBookMap(db, { userId, bookKey: key, title: 'A', root: { name: '一' } });
    await createBookMap(db, { userId, bookKey: key, title: 'B', root: { name: '二' } });

    await saveBookMap(db, { userId, mapId: a.id, root: { name: '一改' } });
    const maps = await listBookMaps(db, { userId, bookKey: key });
    expect(maps.find((m) => m.title === 'A')?.root.name).toBe('一改');
    expect(maps.find((m) => m.title === 'B')?.root.name).toBe('二');
  });

  it('改名', async () => {
    const { id } = await createBookMap(db, { userId, bookKey: key, title: '旧名', root: { name: 'x' } });
    await renameBookMap(db, { userId, mapId: id, title: '新名' });
    const maps = await listBookMaps(db, { userId, bookKey: key });
    expect(maps[0].title).toBe('新名');
  });

  it('删一张，别的还在', async () => {
    const a = await createBookMap(db, { userId, bookKey: key, title: 'A', root: { name: 'a' } });
    await createBookMap(db, { userId, bookKey: key, title: 'B', root: { name: 'b' } });
    await deleteBookMap(db, { userId, mapId: a.id });
    const maps = await listBookMaps(db, { userId, bookKey: key });
    expect(maps.map((m) => m.title)).toEqual(['B']);
  });

  it('删导图不删笔记，只断开节点关联', async () => {
    const { id } = await createBookMap(db, { userId, bookKey: key, title: 'A', root: { name: 'a' } });
    await addNote(db, { userId, bookKey: key, body: '挂在节点上', mapId: id, nodeName: '专注' });

    await deleteBookMap(db, { userId, mapId: id });
    const notes = await listNotes(db, { userId, bookKey: key });
    const note = notes.find((n) => n.body === '挂在节点上');
    expect(note).toBeTruthy();
    expect(note?.map_id).toBeNull();
  });
});

describe('技能也有自己的导图和笔记', () => {
  const skill = 'Rust 所有权';

  it('技能的导图与书互不干扰', async () => {
    await createBookMap(db, {
      userId,
      bookKey: skill,
      kind: 'skill',
      title: '概念图',
      root: { name: '所有权' },
    });
    await createBookMap(db, {
      userId,
      bookKey: skill,
      title: '同名的书',
      root: { name: '一本书' },
    });

    const skillMaps = await listBookMaps(db, { userId, bookKey: skill, kind: 'skill' });
    const bookMaps = await listBookMaps(db, { userId, bookKey: skill, kind: 'book' });
    expect(skillMaps.map((m) => m.title)).toEqual(['概念图']);
    expect(bookMaps.map((m) => m.title)).toEqual(['同名的书']);
  });

  it('技能的笔记与书互不干扰', async () => {
    await addNote(db, { userId, bookKey: skill, kind: 'skill', body: '借用检查是别名分析' });
    await addNote(db, { userId, bookKey: skill, body: '书的笔记' });

    const skillNotes = await listNotes(db, { userId, bookKey: skill, kind: 'skill' });
    const bookNotes = await listNotes(db, { userId, bookKey: skill, kind: 'book' });
    expect(skillNotes.map((n) => n.body)).toEqual(['借用检查是别名分析']);
    expect(bookNotes.map((n) => n.body)).toEqual(['书的笔记']);
  });

  it('书架的角标只数书', async () => {
    await addNote(db, { userId, bookKey: '一本真书::某人', body: '书笔记' });
    await addNote(db, { userId, bookKey: 'Rust', kind: 'skill', body: '技能笔记' });
    await createBookMap(db, { userId, bookKey: 'Rust', kind: 'skill', title: '图', root: { name: 'x' } });

    const extras = await bookExtras(db, { userId });
    expect(extras.get('Rust')).toBeUndefined();
    expect(extras.get('一本真书::某人')?.notes).toBe(1);
  });
});
