/**
 * 用真实种子数据验证按信任等级裁剪的结果。
 *
 * 单测里的假记录字段很少，真正要验的是「这套裁剪在真实数据上还成立」：
 *   · trusted 档下模型仍能看见城市名（不然助手回答不了「我去过哪些城市」）
 *   · semi 档下城市名消失，只剩天数、评分这类数值
 *   · 私密与含他人姓名的记录不进上下文
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import { listRecords } from '@/lib/db/records';
import { seedIfEmpty } from '@/lib/local/seed';
import { buildScopedContext } from '@/lib/local/scoped-context';

let db: PgliteDbClient;
let userId: string;
let records: Awaited<ReturnType<typeof listRecords>>;

beforeAll(async () => {
  db = await PgliteDbClient.create({ dataDir: 'memory://' });
  await migrate(db);

  const user = await db.query<{ id: string }>(
    "insert into app_user (email) values ('scope@example.com') returning id",
  );
  userId = user[0].id;

  await seedIfEmpty(db, userId);
  records = await listRecords(db, { userId, limit: 3000 });
});

afterAll(async () => {
  await db.close();
});

const scope = (tier: 'trusted' | 'semi' | 'untrusted') =>
  buildScopedContext({ records, tier, providerId: 'p-seed' });

describe('真实种子数据上的裁剪', () => {
  it('种子数据确实灌进来了', () => {
    expect(records.length).toBeGreaterThan(50);
  });

  it('trusted：城市名看得见 —— 否则助手回答不了「我去过哪些城市」', () => {
    const out = scope('trusted');
    expect(out.text).toContain('泉州');
    expect(out.counts.masked + out.counts.numbers).toBeGreaterThan(0);
  });

  it('semi：城市名消失，数值还在', () => {
    const out = scope('semi');
    expect(out.text).not.toContain('泉州');
    // 天数、评分这类数值照发
    expect(out.text).toMatch(/停留|天数|评分|时长/);
  });

  it('semi：一条文本都不发', () => {
    const out = scope('semi');
    for (const line of out.text.split('\n')) {
      if (!line.startsWith('- ')) continue;
      // 数值行只允许：日期 + 括号里的标签与数值
      expect(line).toMatch(/^-\s\d{4}\.\d{2}\.\d{2}（[^）]*）$/);
    }
  });

  it('untrusted 与 semi 一样只发数值', () => {
    const out = scope('untrusted');
    expect(out.text).not.toContain('泉州');
    expect(out.counts.numbers).toBeGreaterThan(0);
  });

  it('被挡下的记录一条都不进上下文', () => {
    const out = scope('trusted');
    const priv = records.filter((r) => r.private);
    for (const p of priv) {
      if (!p.title) continue;
      expect(out.text).not.toContain(p.title);
    }
  });

  it('上下文不会把整库都塞进去', () => {
    const out = scope('trusted');
    expect(out.text.length).toBeLessThan(20000);
  });
});
