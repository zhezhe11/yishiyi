/**
 * 密钥加密、接入点存取、全量导出。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgliteDbClient } from '@/lib/db/drivers/pglite';
import { migrate } from '@/lib/db/migrate';
import {
  listProviders,
  saveProvider,
  deleteProvider,
  setDefaultProvider,
  listTerms,
  addTerm,
  removeTerm,
} from '@/lib/db/providers';
import { encryptSecret, decryptSecret, maskKey } from '@/lib/keys/crypto';
import { buildExport, toMarkdown } from '@/lib/local/export';
import { insertRecord } from '@/lib/db/records';
import { evaluate } from '@/lib/sensitivity/evaluate';

describe('密钥加密（§20）', () => {
  it('加密后能解回来', async () => {
    const plain = 'sk-ant-api03-abcdefghijklmn';
    const cipher = await encryptSecret(plain);
    expect(cipher).not.toContain(plain);
    expect(await decryptSecret(cipher)).toBe(plain);
  });

  it('同一个明文两次加密结果不同（IV 随机）', async () => {
    const a = await encryptSecret('same-key');
    const b = await encryptSecret('same-key');
    expect(a).not.toBe(b);
    expect(await decryptSecret(a)).toBe('same-key');
    expect(await decryptSecret(b)).toBe('same-key');
  });

  it('篡改密文解不开，且不抛错', async () => {
    const cipher = await encryptSecret('secret');
    const tampered = `${cipher.slice(0, -4)}AAAA`;
    expect(await decryptSecret(tampered)).toBeNull();
  });

  it('空值不炸', async () => {
    expect(await encryptSecret('')).toBe('');
    expect(await decryptSecret('')).toBeNull();
  });

  it('掩码只露出尾部', () => {
    expect(maskKey('sk-ant-api03-abcdef123456')).toBe('sk-ant…3456');
    expect(maskKey(null)).toBe('（未设置）');
  });
});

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
    'insert into app_user (email) values ($1) returning id',
    [`s${seq}@example.com`],
  );
  userId = rows[0].id;
});

describe('接入点存取', () => {
  it('新增 → 列出 → 默认切换 → 删除', async () => {
    const cipher = await encryptSecret('sk-test-123456');

    const a = await saveProvider(db, userId, {
      name: '官方',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKeyEnc: cipher,
      models: { parse: 'haiku', analyze: 'sonnet', deep: 'opus' },
      tier: 'trusted',
      channel: 'direct',
    });

    const b = await saveProvider(db, userId, {
      name: '中转站',
      protocol: 'openai',
      baseUrl: 'https://relay.example.com',
      apiKeyEnc: cipher,
      tier: 'semi',
      channel: 'proxy',
    });

    let rows = await listProviders(db, userId);
    expect(rows).toHaveLength(2);

    await setDefaultProvider(db, userId, b.id);
    rows = await listProviders(db, userId);
    expect(rows[0].id).toBe(b.id);
    expect(rows.filter((r) => r.is_default)).toHaveLength(1);

    await deleteProvider(db, userId, a.id);
    rows = await listProviders(db, userId);
    expect(rows).toHaveLength(1);
  });

  it('保存的是密文，不是明文', async () => {
    const cipher = await encryptSecret('sk-plain-value');
    await saveProvider(db, userId, {
      name: '测试',
      protocol: 'anthropic',
      baseUrl: 'https://x',
      apiKeyEnc: cipher,
      tier: 'semi',
      channel: 'proxy',
    });
    const rows = await listProviders(db, userId);
    expect(rows[0].api_key_enc).not.toContain('sk-plain-value');
    expect(await decryptSecret(rows[0].api_key_enc!)).toBe('sk-plain-value');
  });

  it('编辑时不传 Key 就保持原样', async () => {
    const cipher = await encryptSecret('keep-me');
    const { id } = await saveProvider(db, userId, {
      name: 'A',
      protocol: 'anthropic',
      baseUrl: 'https://x',
      apiKeyEnc: cipher,
      tier: 'semi',
      channel: 'proxy',
    });

    await saveProvider(db, userId, {
      id,
      name: 'A2',
      protocol: 'anthropic',
      baseUrl: 'https://y',
      tier: 'trusted',
      channel: 'direct',
    });

    const rows = await listProviders(db, userId);
    expect(rows[0].name).toBe('A2');
    expect(await decryptSecret(rows[0].api_key_enc!)).toBe('keep-me');
  });
});

describe('敏感词典', () => {
  it('新增、列出、删除', async () => {
    await addTerm(db, userId, { term: '老王', category: 'person' });
    await addTerm(db, userId, { term: '某某科技', category: 'org' });
    let terms = await listTerms(db, userId);
    expect(terms).toHaveLength(2);

    await removeTerm(db, userId, '老王');
    terms = await listTerms(db, userId);
    expect(terms.map((t) => t.term)).toEqual(['某某科技']);
  });

  it('重复添加不会产生两条', async () => {
    await addTerm(db, userId, { term: '老王', category: 'person' });
    await addTerm(db, userId, { term: '老王', category: 'org' });
    const terms = await listTerms(db, userId);
    expect(terms).toHaveLength(1);
    expect(terms[0].category).toBe('org');
  });
});

describe('全量导出', () => {
  it('导出包含记录、实体与计数', async () => {
    const verdict = evaluate({
      domain: 'sport',
      payload: { sport: 'run', distanceKm: 5 },
      source: { type: 'manual' },
      providerTier: 'trusted',
      redact: { counts: {}, personCount: 0 },
    });

    await insertRecord(db, {
      userId,
      domain: 'sport',
      kind: 'run',
      occurredAt: new Date('2026-10-30T20:00:00Z'),
      title: '晨跑 5 公里',
      payload: { sport: 'run', distanceKm: 5 },
      confidence: 1,
      verdict,
    });

    const bundle = await buildExport(db, userId);
    expect(bundle.format).toBe('yishiyi-export');
    expect(bundle.counts.records).toBe(1);
    expect(bundle.records[0].title).toBe('晨跑 5 公里');

    const md = toMarkdown(bundle);
    expect(md).toContain('晨跑 5 公里');
    expect(md).toContain('## sport');
    expect(md).not.toContain('sk-');
  });

  it('API Key 只以密文出现在 JSON 里', async () => {
    const cipher = await encryptSecret('sk-should-not-leak');
    await saveProvider(db, userId, {
      name: 'P',
      protocol: 'anthropic',
      baseUrl: 'https://x',
      apiKeyEnc: cipher,
      tier: 'semi',
      channel: 'proxy',
    });

    const bundle = await buildExport(db, userId);
    const json = JSON.stringify(bundle);
    expect(json).not.toContain('sk-should-not-leak');
    expect(bundle.providers).toHaveLength(1);
  });
});