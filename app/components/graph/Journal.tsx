'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { addJournal, deleteJournal, type JournalRow } from '@/lib/db/journal';
import { splitMentions } from '@/lib/journal/mentions';
import { ENTITY_LABEL } from '@/lib/links/extract';
import type { EntityType } from '@/lib/domain/types';

/**
 * 关系网下面的日记。
 *
 * 写到已有的地点、书、人会自动连进关系网；`[[词]]` 新建一个关键词节点。
 * 正文里提到的东西渲染成可点的 —— 和点关系网里的节点是同一个动作。
 */
export function Journal({
  entries,
  filter,
  highlightId,
  onClearFilter,
  onChanged,
  onOpenEntity,
}: {
  entries: JournalRow[];
  /** 正在按某个关键词筛 */
  filter: { id: string; name: string } | null;
  /** 从关系网点过来的那一篇，闪一下 */
  highlightId: string | null;
  onClearFilter: () => void;
  onChanged: () => void;
  onOpenEntity: (entity: { id: string; name: string; type: string }) => void;
}) {
  const { db, userId } = useStore();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function save() {
    if (!db || !userId || !draft.trim()) return;
    setBusy(true);
    try {
      const { links } = await addJournal(db, { userId, body: draft });
      setDraft('');
      onChanged();
      toast.show(links > 0 ? `记下了，连上 ${links} 个节点` : '记下了');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '没记上，再试一次');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!db || !userId) return;
    await deleteJournal(db, { userId, id });
    setConfirming(null);
    onChanged();
  }

  return (
    <div className="card pad journal" id="journal">
      <div className="card-h" style={{ marginBottom: 10 }}>
        <h3>日记</h3>
        <div className="right">
          <span className="badge b-gray">{entries.length} 篇</span>
        </div>
      </div>

      <textarea
        className="input"
        rows={4}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void save();
          }
        }}
        placeholder={'今天在泉州读完了纳瓦尔宝典，想到 [[专注力]] ……\n写到已有的地点、书、人会自动连进关系网；[[词]] 新建一个关键词'}
        style={{ resize: 'vertical', lineHeight: 1.8 }}
      />
      <div className="journal-bar">
        <span>Ctrl / ⌘ + Enter 保存</span>
        <button
          className="btn btn-sm btn-primary"
          onClick={() => void save()}
          disabled={busy || !draft.trim()}
        >
          {busy ? '保存中…' : '记下'}
        </button>
      </div>

      {filter ? (
        <div className="journal-filter">
          只看提到「{filter.name}」的日记
          <button type="button" onClick={onClearFilter} aria-label="取消筛选">
            ×
          </button>
        </div>
      ) : null}

      {entries.length === 0 ? (
        <p className="journal-empty">
          {filter
            ? `还没有日记提到「${filter.name}」。`
            : '还没写过。写一段，提到的东西会出现在上面的关系网里。'}
        </p>
      ) : (
        <div className="journal-list">
          {entries.map((j) => (
            <article
              key={j.id}
              id={`journal-${j.id}`}
              className={`journal-item${highlightId === j.id ? ' flash' : ''}`}
            >
              <header>
                <time>{stamp(j.created_at)}</time>
                {confirming === j.id ? (
                  <span className="journal-confirm">
                    <button type="button" onClick={() => void remove(j.id)}>
                      确认删除
                    </button>
                    <button type="button" onClick={() => setConfirming(null)}>
                      取消
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="journal-del"
                    aria-label="删除这篇日记"
                    onClick={() => setConfirming(j.id)}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                )}
              </header>
              <p>
                {splitMentions(j.body, j.links).map((part, i) => {
                  const hit = part.id ? j.links.find((l) => l.id === part.id) : null;
                  return hit ? (
                    <button
                      key={i}
                      type="button"
                      className={`journal-link t-${hit.type}`}
                      title={`${ENTITY_LABEL[hit.type as EntityType] ?? hit.type} · 点击跳转`}
                      onClick={() => onOpenEntity(hit)}
                    >
                      {part.text}
                    </button>
                  ) : (
                    <span key={i}>{part.text}</span>
                  );
                })}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function stamp(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
