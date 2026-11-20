'use client';

import { useState } from 'react';

import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import {
  listStarred,
  setItemNote,
  setStarred,
  type StarredItem,
} from '@/lib/db/feeds';

/**
 * 日报收藏 —— 单独的一处，不混进学习记录。
 *
 * 「这篇我要留着」和「我今天学了什么」是两件事：收藏是素材库，
 * 记录是发生过的事。混在一起会让时间轴变成垃圾桶。
 */
export function CollectionView({ onGoFeed }: { onGoFeed: () => void }) {
  const { db, userId } = useStore();
  const toast = useToast();
  const [rev, setRev] = useState(0);

  const { data, loading } = useAsyncData<StarredItem[]>(
    `digest-stars:${userId ?? ''}:${rev}`,
    async () => {
      if (!db || !userId) return [];
      return listStarred(db, { userId });
    },
  );

  const list = data ?? [];

  async function unstar(item: StarredItem) {
    if (!db || !userId) return;
    await setStarred(db, { userId, id: item.id, starred: false });
    setRev((n) => n + 1);
    toast.show('已移出收藏');
  }

  async function saveNote(item: StarredItem, note: string) {
    if (!db || !userId) return;
    const before = item.note ?? '';
    if (note.trim() === before) return;
    await setItemNote(db, { userId, id: item.id, note });
    setRev((n) => n + 1);
    toast.show(note.trim() ? '心得已保存' : '已清空心得很');
  }

  if (!loading && list.length === 0) {
    return (
      <div className="card pad">
        <p style={{ fontSize: 13, color: 'var(--txt-3)', lineHeight: 1.8, marginBottom: 14 }}>
          还没有收藏。在日报内容里点条目右边的 ☆，它就会出现在这里 ——
          收藏只是「留着以后看」，不会写进学习记录。
        </p>
        <button className="btn btn-primary" onClick={onGoFeed}>
          去日报内容
        </button>
      </div>
    );
  }

  return (
    <div className="card pad">
      <div className="card-h" style={{ marginBottom: 10 }}>
        <h3>收藏</h3>
        <span className="sub">{list.length} 条</span>
      </div>

      <div className="acts" style={{ margin: '0 -6px' }}>
        {list.map((item) => (
          <div className="rec" key={item.id} style={{ alignItems: 'flex-start' }}>
            <div className="rec-body" style={{ minWidth: 0 }}>
              <div className="rec-title">
                <a href={item.link} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
              </div>

              {item.summary ? (
                <div className="rec-note">{truncate(item.summary, 120)}</div>
              ) : null}

              <div className="rec-meta">
                <span className="badge b-gray">
                  <i
                    style={{
                      display: 'inline-block',
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: item.interest_dot ?? 'var(--txt-3)',
                      marginRight: 5,
                    }}
                  />
                  {item.interest_name}
                </span>
                <span>{item.feed_title}</span>
                <span>{collectedAt(item)}</span>
              </div>

              <NoteField item={item} onSave={saveNote} />
            </div>

            <div className="rec-act">
              <a className="btn btn-sm" href={item.link} target="_blank" rel="noreferrer">
                打开原文
              </a>
              <button className="btn btn-sm" onClick={() => void unstar(item)}>
                取消收藏
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function NoteField({
  item,
  onSave,
}: {
  item: StarredItem;
  onSave: (item: StarredItem, note: string) => void;
}) {
  const [value, setValue] = useState(item.note ?? '');
  const [editing, setEditing] = useState(false);

  if (!editing) {
    return (
      <button
        className="digest-note-btn"
        onClick={() => setEditing(true)}
        style={{
          marginTop: 6,
          fontSize: 12,
          color: value ? 'var(--txt-2)' : 'var(--txt-3)',
          textAlign: 'left',
          lineHeight: 1.7,
        }}
      >
        {value ? `心得：${value}` : '＋ 记一句心得（为什么留着它）'}
      </button>
    );
  }

  return (
    <textarea
      className="input"
      autoFocus
      rows={2}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        setEditing(false);
        onSave(item, value);
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.blur();
      }}
      placeholder="为什么留着它？（收藏本身不进学习记录）"
      style={{ marginTop: 6, width: '100%', resize: 'vertical', fontSize: 12.5 }}
    />
  );
}

function collectedAt(item: StarredItem): string {
  const iso = item.starred_at ?? item.first_seen_at;
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} 收藏`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
