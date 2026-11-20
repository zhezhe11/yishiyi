'use client';

import { useCallback, useState } from 'react';

import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import {
  listFeeds,
  listInterests,
  listItems,
  markFeedFetched,
  saveItems,
  type FeedItemRow,
  type FeedRow,
  type InterestRow,
} from '@/lib/db/feeds';
import { fetchFeed, type Via } from '@/lib/feeds/fetch';

export interface DigestData {
  interests: InterestRow[];
  feeds: FeedRow[];
  items: FeedItemRow[];
}

/**
 * 日报的数据层：领域、订阅源、条目。
 *
 * 「刷新」是逐个源串行抓的 —— 公共转码服务有速率限制，并发猛冲会被拒。
 */
export function useDigest() {
  const { db, userId } = useStore();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, reload } = useAsyncData<DigestData>(
    `digest:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return { interests: [], feeds: [], items: [] };
      const [interests, feeds, items] = await Promise.all([
        listInterests(db, { userId }),
        listFeeds(db, { userId }),
        listItems(db, { userId, limit: 300 }),
      ]);
      return { interests, feeds, items };
    },
  );

  const refresh = useCallback(async () => {
    if (!db || !userId) return;
    setBusy(true);
    setError(null);
    setNote(null);

    try {
      const feeds = data?.feeds ?? [];
      if (feeds.length === 0) {
        setError('还没有订阅源 —— 先给一个领域加个 RSS 地址');
        return;
      }

      let added = 0;
      const problems: string[] = [];

      for (const f of feeds) {
        try {
          const res = await fetchFeed(f.url, (f.via as Via | null) ?? null);
          added += await saveItems(db, { userId, feedId: f.id, items: res.items });
          await markFeedFetched(db, { userId, id: f.id, via: res.via, error: null });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          problems.push(`${f.title}：${msg}`);
          await markFeedFetched(db, { userId, id: f.id, error: msg });
        }
      }

      await reload();
      setNote(added > 0 ? `新增 ${added} 条` : '没有新内容');
      setError(problems.length > 0 ? problems.join('；') : null);
    } finally {
      setBusy(false);
    }
  }, [db, userId, data?.feeds, reload]);

  // 上次成功抓取的时间 —— 自动更新按它判断今天拉过没有
  const lastFetchedAt = (data?.feeds ?? []).reduce<number | null>((max, f) => {
    if (!f.last_fetched_at) return max;
    const t = new Date(f.last_fetched_at).getTime();
    return max === null || t > max ? t : max;
  }, null);

  return {
    interests: data?.interests ?? [],
    feeds: data?.feeds ?? [],
    items: data?.items ?? [],
    lastFetchedAt,
    busy,
    note,
    error,
    refresh,
    reload,
  };
}
