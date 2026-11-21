'use client';

import { useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { SearchBox } from '@/components/ui/SearchBox';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import {
  addJournal,
  deleteJournal,
  updateJournal,
  type JournalRow,
} from '@/lib/db/journal';
import { splitMentions } from '@/lib/journal/mentions';
import { ENTITY_LABEL } from '@/lib/links/extract';
import type { EntityType } from '@/lib/domain/types';

/**
 * 关系网下面的日记。
 *
 * 左边目录管所有日记（搜索、跳转），右边写作与正文。
 * 写到已有的地点、书、人会自动连进关系网；`[[词]]` 新建一个关键词节点。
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
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const kw = q.trim().toLowerCase();
  const shown = kw
    ? entries.filter(
        (j) =>
          j.body.toLowerCase().includes(kw) ||
          j.links.some((l) => l.name.toLowerCase().includes(kw)),
      )
    : entries;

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

  async function saveEdit() {
    if (!db || !userId || !editing) return;
    if (!editing.body.trim()) {
      toast.show('日记不能为空');
      return;
    }
    try {
      await updateJournal(db, { userId, id: editing.id, body: editing.body });
      setEditing(null);
      onChanged();
      toast.show('已保存');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '没保存上');
    }
  }

  async function remove(id: string) {
    if (!db || !userId) return;
    await deleteJournal(db, { userId, id });
    setConfirming(null);
    onChanged();
  }

  function jumpTo(id: string) {
    const el = document.getElementById(`journal-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    window.setTimeout(() => el.classList.remove('flash'), 1200);
  }

  return (
    <div className="card pad journal" id="journal">
      <div className="card-h" style={{ marginBottom: 10 }}>
        <h3>日记</h3>
        <div className="right">
          <span className="badge b-gray">
            {kw ? `${shown.length} / ${entries.length} 篇` : `${entries.length} 篇`}
          </span>
        </div>
      </div>

      <div className="journal-layout">
        {/* ── 目录：管理的入口 ── */}
        <aside className="journal-toc">
          <SearchBox
            className="input journal-search"
            value={q}
            onChange={setQ}
            placeholder="搜日记、搜关键词…"
            ariaLabel="搜索日记"
          />
          <div className="journal-toc-list" ref={threadRef}>
            {shown.length === 0 ? (
              <p className="journal-toc-empty">{kw ? '没有匹配的日记' : '还没有日记'}</p>
            ) : (
              shown.map((j) => (
                <button
                  key={j.id}
                  className="journal-toc-item"
                  onClick={() => jumpTo(j.id)}
                  title={j.body}
                >
                  <time>{dayOf(j.created_at)}</time>
                  <span>{firstLine(j.body)}</span>
                </button>
              ))
            )}
          </div>
        </aside>

        <div className="journal-main">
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

                    {editing?.id === j.id ? (
                      <span className="journal-confirm">
                        <button type="button" onClick={() => void saveEdit()}>
                          保存
                        </button>
                        <button type="button" onClick={() => setEditing(null)}>
                          取消
                        </button>
                      </span>
                    ) : confirming === j.id ? (
                      <span className="journal-confirm">
                        <button type="button" onClick={() => void remove(j.id)}>
                          确认删除
                        </button>
                        <button type="button" onClick={() => setConfirming(null)}>
                          取消
                        </button>
                      </span>
                    ) : (
                      <span className="journal-acts">
                        <button
                          type="button"
                          onClick={() => setEditing({ id: j.id, body: j.body })}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="journal-del"
                          aria-label="删除这篇日记"
                          onClick={() => setConfirming(j.id)}
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </span>
                    )}
                  </header>

                  {editing?.id === j.id ? (
                    <textarea
                      className="input"
                      autoFocus
                      rows={4}
                      value={editing.body}
                      onChange={(e) => setEditing({ id: j.id, body: e.target.value })}
                      style={{ resize: 'vertical', lineHeight: 1.8 }}
                    />
                  ) : (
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
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function firstLine(body: string): string {
  const line = body.split('\n').find((l) => l.trim()) ?? body;
  const t = line.trim();
  return t.length > 14 ? `${t.slice(0, 14)}…` : t;
}

function dayOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function stamp(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
