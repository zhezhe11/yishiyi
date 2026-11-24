'use client';

/**
 * 本机（IndexedDB）旧数据的一次性读取。
 *
 * 服务端模式下应用本身不再打开本地库；只有迁移时才临时打开，
 * 把 local@yishiyi 这个旧用户的记录打包上送。
 */

import type { DbClient } from '@/lib/db/client';
import type { ExportBundle } from '@/lib/local/export';

export interface LocalSource {
  total: number;
  build: () => Promise<ExportBundle>;
  close: () => Promise<void>;
}

export async function openLocalSource(): Promise<LocalSource | null> {
  const [{ PgliteDbClient }, { buildExport }] = await Promise.all([
    import('@/lib/db/drivers/pglite'),
    import('@/lib/local/export'),
  ]);

  const db: DbClient = await PgliteDbClient.create({ dataDir: 'idb://yishiyi' });
  try {
    const users = await db.query<{ id: string }>(
      `select id from app_user where email = 'local@yishiyi' limit 1`,
    );
    const userId = users[0]?.id;
    if (!userId) {
      await db.close();
      return null;
    }
    const count = await db.query<{ n: string }>(
      'select count(*)::text as n from record where user_id = $1 and deleted_at is null',
      [userId],
    );
    const total = Number(count[0]?.n ?? 0);
    if (!Number.isFinite(total) || total === 0) {
      await db.close();
      return null;
    }
    return {
      total,
      build: () => buildExport(db, userId),
      close: () => db.close(),
    };
  } catch {
    // 本地库还没建过表、或被别的标签页占着 —— 当作没有旧数据
    await db.close().catch(() => undefined);
    return null;
  }
}
