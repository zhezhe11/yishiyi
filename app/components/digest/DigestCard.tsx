'use client';

import Link from 'next/link';

import { Icon } from '@/components/ui/Icon';
import { useDigest } from './useDigest';
import type { FeedItemRow, InterestRow } from '@/lib/db/feeds';

const DOTS = ['#1F6F5C', '#4A7C63', '#B07C24', '#B4483C', '#4F5FA8', '#C2703A', '#7C63D8', '#C06CA8'];

/** 首页的日报预览 —— 每个领域两条 */
export function DigestCard() {
  const { interests, feeds, items } = useDigest();

  if (interests.length === 0) {
    return (
      <div className="card pad">
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>日报</h3>
          <span className="sub">DAILY</span>
          <div className="right">
            <Link href="/digest" className="link">
              去设置 →
            </Link>
          </div>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--txt-3)', lineHeight: 1.8 }}>
          还没定关注的领域。定几个你真正在追的方向，每天就有内容送到眼前。
        </p>
      </div>
    );
  }

  const feedInterest = new Map(feeds.map((f) => [f.id, f.interest_id]));

  return (
    <div className="card pad">
      <div className="card-h" style={{ marginBottom: 12 }}>
        <h3>日报</h3>
        <span className="sub">DAILY</span>
        <div className="right">
          <Link href="/digest" className="link">
            全部 →
          </Link>
        </div>
      </div>

      <div className="digest-preview-wrap">
        {interests.map((it) => {
          const list = items.filter((i) => feedInterest.get(i.feed_id) === it.id);
          const unread = list.filter((i) => !i.read_at);
          const show = (unread.length > 0 ? unread : list).slice(0, 2);

          return (
            <div className="digest-preview" key={it.id}>
              <div className="h">
                <i style={{ background: it.dot ?? DOTS[0] }} />
                <b>{it.name}</b>
                <span>
                  {unread.length > 0 ? `${unread.length} 条未读` : `${list.length} 条`}
                </span>
              </div>
              {show.length === 0 ? (
                <p className="digest-empty">还没有内容 —— 挂个 RSS 源</p>
              ) : (
                show.map((item) => <ItemRow key={item.id} item={item} />)
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ItemRow({ item }: { item: FeedItemRow }) {
  return (
    <a
      className="digest-item"
      href={item.link}
      target="_blank"
      rel="noreferrer"
      style={{ opacity: item.read_at ? 0.55 : 1 }}
    >
      <Icon name="inbox" size={12} strokeWidth={1.8} />
      <span>{item.title}</span>
    </a>
  );
}

export type { InterestRow };
