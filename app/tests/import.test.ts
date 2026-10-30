/**
 * 导入器测试：CSV 解析、值归一、GitHub 拉取、落库与撤销。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  commitImport,
  fileFingerprint,
  parseCsv,
  parseCsvTable,
  parseDateValue,
  parseGenericCsv,
  revertImport,
  suggestMapping,
  toBoolean,
  toNumber,
  importFromGitHub,
  githubImporter,
  genericCsvImporter,
} from '@/lib/import';
import { evaluate } from '@/lib/sensitivity/evaluate';

/* ------------------------------------------------------------------ */
/* CSV                                                                  */
/* ------------------------------------------------------------------ */

describe('CSV 解析', () => {
  it('基本行与表头', () => {
    const t = parseCsvTable('a,b\n1,2\n3,4');
    expect(t.header).toEqual(['a', 'b']);
    expect(t.rows).toEqual([
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('引号里的逗号与换行', () => {
    const t = parseCsvTable('name,note\n"张三, 李四","第一行\n第二行"');
    expect(t.rows[0][0]).toBe('张三, 李四');
    expect(t.rows[0][1]).toBe('第一行\n第二行');
  });

  it('双写引号转义', () => {
    const t = parseCsvTable('a\n"他说""你好"""');
    expect(t.rows[0][0]).toBe('他说"你好"');
  });

  it('CRLF 与 BOM', () => {
    const t = parseCsvTable('﻿a,b\r\n1,2\r\n');
    expect(t.header).toEqual(['a', 'b']);
    expect(t.rows).toEqual([['1', '2']]);
  });

  it('表头重名自动加后缀', () => {
    const t = parseCsvTable('a,a,a\n1,2,3');
    expect(t.header).toEqual(['a', 'a_2', 'a_3']);
  });

  it('短行补齐到表头长度', () => {
    const t = parseCsvTable('a,b,c\n1,2');
    expect(t.rows[0]).toEqual(['1', '2', '']);
  });

  it('空文本', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsvTable('').header).toEqual([]);
  });
});

describe('日期与值归一', () => {
  it('常见日期写法', () => {
    expect(parseDateValue('2026-10-30')?.getFullYear()).toBe(2026);
    expect(parseDateValue('2026/10/30')?.getMonth()).toBe(9);
    expect(parseDateValue('2026年10月30日')?.getDate()).toBe(30);
    expect(parseDateValue('2026.10.30')?.getMonth()).toBe(9);
  });

  it('Unix 时间戳', () => {
    expect(parseDateValue('1761811200')?.getTime()).toBe(1761811200 * 1000);
    expect(parseDateValue('1761811200000')?.getTime()).toBe(1761811200000);
  });

  it('歧义格式不猜', () => {
    expect(parseDateValue('03/04/2026')).toBeNull();
  });

  it('数字去掉单位与千分位', () => {
    expect(toNumber('5 km')).toBe(5);
    expect(toNumber('1,234.5')).toBe(1234.5);
    expect(toNumber('¥200')).toBe(200);
    expect(toNumber('abc')).toBeNull();
  });

  it('布尔的中英文写法', () => {
    expect(toBoolean('是')).toBe(true);
    expect(toBoolean('no')).toBe(false);
    expect(toBoolean('1')).toBe(true);
    expect(toBoolean('也许')).toBeNull();
  });
});

describe('列映射推荐', () => {
  const table = parseCsvTable(
    '日期,运动类型,距离,时长,备注\n2026-10-30,跑步,5,32,还行',
  );

  it('能认出日期列', () => {
    const m = suggestMapping(table, 'sport');
    expect(m.dateColumn).toBe('日期');
  });

  it('能认出运动相关字段', () => {
    const m = suggestMapping(table, 'sport');
    expect(m.fields.sport).toBe('运动类型');
    expect(m.fields.distanceKm).toBe('距离');
    expect(m.fields.durationMin).toBe('时长');
  });
});

describe('通用 CSV 导入', () => {
  const csv = [
    '日期,运动类型,距离,时长',
    '2026-10-30,跑步,5,32',
    '2026-10-31,游泳,1.5,45',
    '不是日期,跑步,3,20',
    '2026-11-01,不存在的运动,3,20',
  ].join('\n');

  const mapping = {
    domain: 'sport' as const,
    kind: 'other',
    dateColumn: '日期',
    fields: { sport: '运动类型', distanceKm: '距离', durationMin: '时长' },
  };

  it('合法的行被导入，不合法的被跳过并说明原因', () => {
    const r = parseGenericCsv({ text: csv, mapping });
    expect(r.stats.total).toBe(4);
    expect(r.stats.imported).toBe(2);
    expect(r.stats.skipped).toBe(2);
    expect(r.warnings.length).toBeGreaterThanOrEqual(2);
    expect(
      Object.keys(r.stats.skippedBy).some((k) => k.includes('日期')),
    ).toBe(true);
  });

  it('导入的记录字段已被归一成正确类型', () => {
    const r = parseGenericCsv({ text: csv, mapping });
    const first = r.records[0];
    expect(first.fields.sport).toBe('run');
    expect(typeof first.fields.distanceKm).toBe('number');
    expect(first.fields.distanceKm).toBe(5);
    expect(first.domain).toBe('sport');
  });

  it('中文运动名映射到枚举值', () => {
    const r = parseGenericCsv({ text: csv, mapping });
    expect(r.records[1].fields.sport).toBe('swim');
  });

  it('没有日期列直接返回警告', () => {
    const r = parseGenericCsv({
      text: csv,
      mapping: { ...mapping, dateColumn: '不存在的列' },
    });
    expect(r.records).toHaveLength(0);
    expect(r.warnings[0].reason).toContain('日期列');
  });

  it('空文件', () => {
    const r = parseGenericCsv({ text: '', mapping });
    expect(r.records).toHaveLength(0);
    expect(r.warnings[0].reason).toContain('空的');
  });
});

/* ------------------------------------------------------------------ */
/* GitHub                                                               */
/* ------------------------------------------------------------------ */

function repo(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    name: 'growth-app',
    full_name: 'me/growth-app',
    html_url: 'https://github.com/me/growth-app',
    description: '个人成长助手',
    private: false,
    fork: false,
    archived: false,
    language: 'TypeScript',
    pushed_at: '2026-10-20T10:00:00Z',
    updated_at: '2026-10-20T10:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  };
}

function githubFetch(repos: unknown[], languages: Record<string, number> = { TypeScript: 8000, CSS: 2000 }) {
  return vi.fn(async (url: string) => {
    if (url.endsWith('/user')) {
      return new Response(JSON.stringify({ login: 'me' }), { status: 200 });
    }
    if (url.includes('/user/repos')) {
      return new Response(JSON.stringify(repos), { status: 200 });
    }
    if (url.includes('/languages')) {
      return new Response(JSON.stringify(languages), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('GitHub 导入', () => {
  it('仓库变成作品记录，语言变成技能实体与证据关系', async () => {
    const r = await importFromGitHub({
      token: 't',
      fetchImpl: githubFetch([repo()]),
    });

    expect(r.stats.imported).toBe(1);
    const rec = r.records[0];
    expect(rec.domain).toBe('work');
    expect(rec.fields.title).toBe('growth-app');
    expect(rec.fields.visible).toBe(true);
    expect(rec.sourceRef).toBe('github:repo:1');

    const skills = r.entities.filter((e) => e.type === 'skill').map((e) => e.name);
    expect(skills.sort()).toEqual(['CSS', 'TypeScript']);

    expect(r.links).toHaveLength(2);
    expect(r.links[0].rel).toBe('evidence');
    expect(r.links[0].weight).toBeCloseTo(0.8, 2);
  });

  it('私有仓库标记 visible = false', async () => {
    const r = await importFromGitHub({
      token: 't',
      fetchImpl: githubFetch([repo({ private: true })]),
      includeLanguages: false,
    });
    expect(r.records[0].fields.visible).toBe(false);
  });

  it('跳过 fork 与归档仓库', async () => {
    const r = await importFromGitHub({
      token: 't',
      fetchImpl: githubFetch([repo({ id: 2, fork: true }), repo({ id: 3, archived: true })]),
    });
    expect(r.stats.imported).toBe(0);
    expect(r.stats.skipped).toBe(2);
  });

  it('语言接口失败不影响主流程，只记警告', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('/user')) return new Response(JSON.stringify({ login: 'me' }));
      if (url.includes('/user/repos')) return new Response(JSON.stringify([repo()]));
      return new Response('boom', { status: 500 });
    }) as unknown as typeof fetch;

    const r = await importFromGitHub({ token: 't', fetchImpl: f });
    expect(r.stats.imported).toBe(1);
    expect(r.warnings.some((w) => w.reason.includes('语言构成'))).toBe(true);
  });

  it('Token 无效时抛出可读错误', async () => {
    const f = vi.fn(async () => new Response('', { status: 401 })) as unknown as typeof fetch;
    await expect(importFromGitHub({ token: 'bad', fetchImpl: f })).rejects.toThrow(
      'GitHub Token 无效或已过期',
    );
  });

  it('导入器声明了 S3 基线与他人隐私风险', () => {
    expect(githubImporter.baseLevel).toBe('S3');
    expect(githubImporter.thirdPartyRisk).toBe('possible');
    expect(genericCsvImporter.id).toBe('generic-csv');
  });
});

/* ------------------------------------------------------------------ */
/* 私有仓库的敏感度升级                                                  */
/* ------------------------------------------------------------------ */

describe('私有项目的敏感度（策略中的条件升级）', () => {
  it('visible=false 让作品记录升到 S3', () => {
    const v = evaluate({
      domain: 'work',
      payload: { title: '客户交易系统', workType: 'project', visible: false },
      source: { type: 'import', baseLevel: 'S1' },
      providerTier: 'trusted',
    });
    expect(v.level).toBe('S3');
    expect(v.reasons.join()).toContain('privateProject');
  });

  it('公开作品不升级', () => {
    const v = evaluate({
      domain: 'work',
      payload: { title: '开源项目', workType: 'project', visible: true },
      source: { type: 'manual' },
      providerTier: 'trusted',
    });
    expect(v.level).toBe('S1');
  });
});

/* ------------------------------------------------------------------ */
/* 落库                                                                 */
/* ------------------------------------------------------------------ */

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
    `insert into app_user (email) values ($1) returning id`,
    [`imp${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('导入落库', () => {
  const csv = '日期,运动类型,距离,时长\n2026-10-30,跑步,5,32\n2026-10-31,游泳,1.5,45';
  const mapping = {
    domain: 'sport' as const,
    kind: 'other',
    dateColumn: '日期',
    fields: { sport: '运动类型', distanceKm: '距离', durationMin: '时长' },
  };

  it('记录、指标、同步日志、批次统计都写进去', async () => {
    const parsed = parseGenericCsv({ text: csv, mapping });
    const res = await commitImport({
      db,
      userId,
      importerId: 'generic-csv',
      importerName: '通用 CSV',
      baseLevel: 'S1',
      result: parsed,
      fileName: 'sport.csv',
      fileHash: fileFingerprint(csv),
    });

    expect(res.imported).toBe(2);
    expect(res.skipped).toBe(0);

    const recs = await db.query<{ domain: string }>(
      'select domain from record where user_id = $1',
      [userId],
    );
    expect(recs).toHaveLength(2);

    const metrics = await db.query<{ metric_key: string }>(
      `select distinct metric_key from metric_value where user_id = $1`,
      [userId],
    );
    expect(metrics.map((m) => m.metric_key)).toContain('sport.distance_km');

    const changes = await db.query<{ n: string }>(
      'select count(*)::text as n from sync_change where user_id = $1',
      [userId],
    );
    expect(Number(changes[0].n)).toBe(2);

    const batch = await db.query<{ status: string; stats: { imported: number } }>(
      'select status, stats from import_batch where user_id = $1',
      [userId],
    );
    expect(batch[0].status).toBe('imported');
    expect(batch[0].stats.imported).toBe(2);
  });

  it('重复导入同一文件直接拒绝', async () => {
    const parsed = parseGenericCsv({ text: csv, mapping });
    const hash = fileFingerprint(csv);
    await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S1', result: parsed, fileHash: hash,
    });
    const again = await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S1', result: parsed, fileHash: hash,
    });
    expect(again.duplicateFile).toBe(true);
    expect(again.imported).toBe(0);
  });

  it('有 sourceRef 的记录第二次导入会被跳过', async () => {
    const withRef = {
      ...parseGenericCsv({ text: csv, mapping }),
      records: parseGenericCsv({ text: csv, mapping }).records.map((r, i) => ({
        ...r,
        sourceRef: `row-${i}`,
      })),
    };
    const first = await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S1', result: withRef,
    });
    expect(first.imported).toBe(2);

    const second = await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S1', result: withRef,
    });
    expect(second.imported).toBe(0);
    expect(second.skippedBy['已导入过']).toBe(2);
  });

  it('导入源基线会抬高记录敏感度', async () => {
    const parsed = parseGenericCsv({ text: csv, mapping });
    await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S3', result: parsed,
    });
    const recs = await db.query<{ sensitivity: string }>(
      'select sensitivity from record where user_id = $1',
      [userId],
    );
    expect(recs.every((r) => r.sensitivity === 'S3')).toBe(true);
  });

  it('撤销会软删该批次产生的记录', async () => {
    const parsed = parseGenericCsv({ text: csv, mapping });
    const res = await commitImport({
      db, userId, importerId: 'generic-csv', importerName: 'CSV',
      baseLevel: 'S1', result: parsed,
    });

    const n = await revertImport(db, { userId, batchId: res.batchId });
    expect(n).toBe(2);

    const alive = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1 and deleted_at is null',
      [userId],
    );
    expect(Number(alive[0].n)).toBe(0);
  });

  it('GitHub 结果能落库，实体与证据关系都在', async () => {
    const parsed = await importFromGitHub({
      token: 't',
      fetchImpl: githubFetch([repo()]),
    });

    const res = await commitImport({
      db, userId, importerId: 'github', importerName: 'GitHub',
      baseLevel: 'S3', result: parsed,
    });

    expect(res.imported).toBe(1);
    expect(res.entities).toBeGreaterThanOrEqual(3); // 1 项目 + 2 语言
    expect(res.links).toBe(2);

    const ents = await db.query<{ type: string; name: string }>(
      'select type, name from entity where user_id = $1 order by type, name',
      [userId],
    );
    expect(ents.map((e) => `${e.type}:${e.name}`)).toEqual([
      'project:growth-app',
      'skill:CSS',
      'skill:TypeScript',
    ]);

    const rec = await db.query<{ sensitivity: string }>(
      'select sensitivity from record where user_id = $1',
      [userId],
    );
    expect(rec[0].sensitivity).toBe('S3');
  });
});