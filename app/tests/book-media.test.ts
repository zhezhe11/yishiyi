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
  clearBookMap,
  deleteNote,
  getBookMap,
  listNotes,
  saveBookMap,
} from '@/lib/db/book-notes';
import { countNodes, outlineFromTree, parseOutline } from '@/lib/local/outline';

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
    await saveBookMap(db, { userId, bookKey: key, root: { name: '深度工作' } });
    await addNote(db, { userId, bookKey: '另一本::某人', body: '两条中的一条' });
    await addNote(db, { userId, bookKey: '另一本::某人', body: '两条中的第二条' });

    const extras = await bookExtras(db, { userId });
    expect(extras.get(key)).toEqual({ notes: 1, hasMap: true });
    expect(extras.get('另一本::某人')).toEqual({ notes: 2, hasMap: false });
  });
});

describe('思维导图', () => {
  const key = '深度工作::卡尔·纽波特';

  it('没存过返回 null', async () => {
    expect(await getBookMap(db, { userId, bookKey: key })).toBeNull();
  });

  it('保存后能读回树', async () => {
    const root = {
      name: '深度工作',
      children: [
        { name: '专注' },
        { name: '时间块', children: [{ name: '上午两小时' }] },
      ],
    };
    await saveBookMap(db, { userId, bookKey: key, root });
    expect(await getBookMap(db, { userId, bookKey: key })).toEqual(root);
  });

  it('同一本书再存是覆盖不是新增', async () => {
    await saveBookMap(db, { userId, bookKey: key, root: { name: '第一版' } });
    await saveBookMap(db, { userId, bookKey: key, root: { name: '第二版' } });
    const map = await getBookMap(db, { userId, bookKey: key });
    expect(map?.name).toBe('第二版');
  });

  it('清空', async () => {
    await saveBookMap(db, { userId, bookKey: key, root: { name: '要清掉' } });
    await clearBookMap(db, { userId, bookKey: key });
    expect(await getBookMap(db, { userId, bookKey: key })).toBeNull();
  });
});

describe('大纲解析', () => {
  it('缩进决定层级', () => {
    const tree = parseOutline('书\n  一\n    细节\n  二');
    expect(tree).toEqual({
      name: '书',
      children: [
        { name: '一', children: [{ name: '细节' }] },
        { name: '二' },
      ],
    });
  });

  it('忽略列表前缀和空行', () => {
    const tree = parseOutline('- 书\n\n  - 一\n  - 2. 二');
    expect(tree?.children?.map((c) => c.name)).toEqual(['一', '二']);
  });

  it('空 children 会被剪掉', () => {
    const tree = parseOutline('书\n  一');
    expect(tree).toEqual({ name: '书', children: [{ name: '一' }] });
  });

  it('空文本返回 null', () => {
    expect(parseOutline('   \n\n ')).toBeNull();
  });

  it('缩进回退不会挂错父节点', () => {
    const tree = parseOutline('根\n  A\n    A1\n  B\n    B1\n      B1a');
    expect(tree?.children?.map((c) => c.name)).toEqual(['A', 'B']);
    expect(tree?.children?.[1].children?.[0].children?.[0].name).toBe('B1a');
  });

  it('写出来再读回去，结构不变', () => {
    const original = {
      name: '书',
      children: [
        { name: '一', children: [{ name: '细节一' }, { name: '细节二' }] },
        { name: '二' },
      ],
    };
    expect(parseOutline(outlineFromTree(original))).toEqual(original);
    expect(countNodes(original)).toBe(5);
  });
});