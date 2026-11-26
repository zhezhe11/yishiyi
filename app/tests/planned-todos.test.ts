import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { listTodos } from '@/lib/db/todos';
import {
  addPlannedTodos,
  cleanPlanText,
  planDomain,
  planKind,
} from '@/lib/local/planned-todos';

describe('计划到待办', () => {
  it('复习多元分析归到学习，不写成已发生记录', () => {
    expect(planDomain('复习多元分析')).toBe('skill');
    expect(planKind('复习多元分析', 'skill')).toBe('skill_practice');
  });

  it('跑步与阅读分别归到对应板块', () => {
    expect(planKind('明天跑步 5 公里', planDomain('明天跑步 5 公里'))).toBe('run');
    expect(planDomain('读完原则')).toBe('reading');
  });

  it('清掉「将要/准备」等前缀，不把问句变成待办', () => {
    expect(cleanPlanText('将要复习多元分析。')).toBe('复习多元分析');
    expect(cleanPlanText('准备  跑步')).toBe('跑步');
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
    [`plan${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('计划写入待办', () => {
  it('按板块和类型写入', async () => {
    const added = await addPlannedTodos(db, {
      userId,
      plans: ['将要复习多元分析', '明天跑步 5 公里'],
    });
    expect(added.map((t) => [t.domain, t.kind])).toEqual([
      ['skill', 'skill_practice'],
      ['sport', 'run'],
    ]);

    const todos = await listTodos(db, { userId });
    // 时间词也一并去掉：待办标题不该写死「明天」
    expect(todos.map((t) => t.title)).toEqual(['复习多元分析', '跑步 5 公里']);
  });

  it('同一个未完成待办不重复添加，问句跳过', async () => {
    const first = await addPlannedTodos(db, { userId, plans: ['复习多元分析'] });
    const second = await addPlannedTodos(db, {
      userId,
      plans: ['复习多元分析', '你要复习吗？'],
    });
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    expect(await listTodos(db, { userId })).toHaveLength(1);
  });
});
