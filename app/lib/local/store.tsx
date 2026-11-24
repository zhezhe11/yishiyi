'use client';

/**
 * 本地数据仓库（浏览器内 PGlite）。
 *
 * 数据存在 IndexedDB 里，不出设备。同一套 SQL 与服务端 Postgres 一致
 * （§28.9 选 PGlite 的理由）。云端同步接上之后，这里会多一个 pull/push 循环。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type { DbClient } from '@/lib/db/client';
import type { RecordRow } from '@/lib/db/records';
import type { Domain } from '@/lib/domain/types';
import { useAuth } from '@/components/auth/AuthProvider';
import { remoteDb } from '@/lib/data/remote';

export type StoreStatus = 'loading' | 'ready' | 'error';

export interface AddRecordInput {
  domain: Domain;
  kind: string;
  occurredAt: Date;
  title: string;
  payload: Record<string, unknown>;
  note?: string | null;
}

export interface Store {
  status: StoreStatus;
  error?: string;
  records: RecordRow[];
  /** 首次灌入的示例数据是否还在 */
  seeded: boolean;
  /** 底层数据库句柄 —— 设置页、导入页等直接查询用 */
  db: DbClient | null;
  userId: string | null;
  refresh: () => Promise<void>;
  /** 写入一条记录，返回它的 id（调用方需要把别的数据和它关联时用） */
  add: (input: AddRecordInput) => Promise<string>;
  clearAll: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);

const LOCAL_EMAIL = 'local@yishiyi';

export function LocalDbProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<StoreStatus>('loading');
  const [error, setError] = useState<string>();
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [db, setDb] = useState<DbClient | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  const dbRef = useRef<DbClient | null>(null);
  const userIdRef = useRef<string | null>(null);

  /**
   * 两种模式：
   *   · 登录了（服务端在）→ db 换成 remoteDb，helper 把操作发给服务器
   *   · 没有账号服务（静态包 / 桌面端）→ 照旧用浏览器内 PGlite
   */
  const auth = useAuth();
  const remoteUserId = auth.status === 'user' ? (auth.user?.id ?? null) : null;

  const load = useCallback(async (db: DbClient, userId: string) => {
    const { listRecords } = await import('@/lib/db/records');
    const rows = await listRecords(db, { userId, limit: 3000 });
    setRecords(rows);
  }, []);

  useEffect(() => {
    if (!remoteUserId) return;
    let cancelled = false;
    const db = remoteDb;
    dbRef.current = db;
    userIdRef.current = remoteUserId;

    (async () => {
      try {
        await load(db, remoteUserId);
        if (cancelled) return;
        setSeeded(false);
        setDb(db);
        setUserId(remoteUserId);
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [remoteUserId, load]);

  // 登录页 / 检查中：不开库，也不留旧用户的数据
  useEffect(() => {
    if (auth.status === 'user' || auth.status === 'offline') return;
    dbRef.current = null;
    userIdRef.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 账号切换时清空，属于外部状态同步
    setDb(null);
    setUserId(null);
    setRecords([]);
    setStatus('loading');
  }, [auth.status]);

  useEffect(() => {
    if (auth.status !== 'offline') return;
    let cancelled = false;

    (async () => {
      try {
        // 动态导入 —— PGlite 带 WASM，只在浏览器里加载
        const [{ PgliteDbClient }, { migrate }, seedMod] = await Promise.all([
          import('@/lib/db/drivers/pglite'),
          import('@/lib/db/migrate'),
          import('@/lib/local/seed'),
        ]);
        const db = await PgliteDbClient.create({ dataDir: 'idb://yishiyi' });
        if (cancelled) {
          await db.close();
          return;
        }
        dbRef.current = db;

        await migrate(db);

        // 本地用户（还没有登录体系）
        const existing = await db.query<{ id: string }>(
          'select id from app_user where email = $1',
          [LOCAL_EMAIL],
        );
        let userId = existing[0]?.id;
        if (!userId) {
          const created = await db.query<{ id: string }>(
            `insert into app_user (email, display_name, track)
             values ($1, '我', 'career') returning id`,
            [LOCAL_EMAIL],
          );
          userId = created[0].id;
        }
        userIdRef.current = userId;

        const didSeed = await seedMod.seedIfEmpty(db, userId);
        if (cancelled) return;
        setSeeded(didSeed);

        await load(db, userId);
        if (!cancelled) {
          setDb(db);
          setUserId(userId);
          setStatus('ready');
        }

        // 回填实体链接放到「就绪」之后、不等它 —— 它只影响详情页的关联，
        // 不该让首屏多等一轮查询。新写入的记录在 add() 里当场就抽了。
        void import('@/lib/db/record-entities')
          .then(({ backfillLinks }) => backfillLinks(db, { userId }))
          .catch(() => {
            /* 回填失败下次启动再补 */
          });
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [auth.status, load]);

  const refresh = useCallback(async () => {
    const db = dbRef.current;
    const userId = userIdRef.current;
    if (db && userId) await load(db, userId);
  }, [load]);

  const add = useCallback(
    async (input: AddRecordInput) => {
      const db = dbRef.current;
      const userId = userIdRef.current;
      if (!db || !userId) throw new Error('数据还没准备好，请稍候');

      const [
        { insertRecord },
        { evaluate },
        { POLICY_VERSION },
        { redact },
        { readPrefs },
      ] = await Promise.all([
        import('@/lib/db/records'),
        import('@/lib/sensitivity/evaluate'),
        import('@/lib/sensitivity/policy'),
        import('@/lib/redact'),
        import('@/lib/local/prefs'),
      ]);

      const prefs = readPrefs();

      // 写入前扫一遍将要落库的文本，判定才算数
      const scan = redact(
        [input.title, input.note ?? '', ...stringValues(input.payload)].join(' '),
        { providerId: 'local' },
      );

      const verdict = evaluate({
        domain: input.domain,
        payload: input.payload,
        note: input.note ?? null,
        source: { type: 'manual' },
        providerTier: 'trusted',
        redact: { counts: scan.counts, personCount: scan.personCount },
        thirdPartyNamePolicy: prefs.thirdPartyNamePolicy,
        aggregatePsychState: prefs.aggregatePsychState,
      });

      const created = await insertRecord(db, {
        userId,
        domain: input.domain,
        kind: input.kind,
        occurredAt: input.occurredAt,
        title: input.title,
        note: input.note ?? null,
        payload: input.payload,
        confidence: 1,
        verdict,
        policyVersion: POLICY_VERSION,
        source: 'manual',
      });

      setSeeded(false);
      // 立刻抽实体，写进「记录 ↔ 实体」的边表 —— 详情页和实体页都靠它
      try {
        const { indexRecord } = await import('@/lib/db/record-entities');
        await indexRecord(db, {
          userId,
          recordId: created.id,
          domain: input.domain,
          payload: input.payload,
          title: input.title,
          note: input.note ?? null,
        });
      } catch {
        // 抽实体失败不该阻断记录落库；下次回填会补上
      }
      // 只把新的这一条放进内存，不整表重读 —— 记录多了以后，每写一笔都重读
      // 几千行再让所有视图重算，是「点了之后顿一下」的主要来源
      const { getRecord } = await import('@/lib/db/records');
      const row = await getRecord(db, { userId, id: created.id });
      if (row) setRecords((prev) => insertByTime(prev, row));
      else await load(db, userId);
      // 返回 id —— 待办完成时会拿它把「待办」和「记录」连起来
      return created.id;
    },
    [load],
  );

  const clearAll = useCallback(async () => {
    const db = dbRef.current;
    const userId = userIdRef.current;
    if (!db || !userId) return;
    const { softDeleteAllRecords } = await import('@/lib/db/records');
    await softDeleteAllRecords(db, { userId });
    setSeeded(false);
    await load(db, userId);
  }, [load]);

  const value = useMemo<Store>(
    () => ({
      status,
      error,
      records,
      seeded,
      db,
      userId,
      refresh,
      add,
      clearAll,
    }),
    [status, error, records, seeded, db, userId, refresh, add, clearAll],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useStore 必须在 LocalDbProvider 内使用');
  return ctx;
}

function stringValues(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(stringValues);
  if (v && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).flatMap(stringValues);
  }
  return [];
}

/** 按 occurred_at 倒序插入 —— 和 listRecords 的排序一致 */
export function insertByTime(rows: RecordRow[], row: RecordRow): RecordRow[] {
  const t = new Date(row.occurred_at).getTime();
  const rest = rows.filter((r) => r.id !== row.id);
  const i = rest.findIndex((r) => new Date(r.occurred_at).getTime() <= t);
  if (i === -1) return [...rest, row];
  return [...rest.slice(0, i), row, ...rest.slice(i)];
}
