'use client';

import { useEffect, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { MindMap } from '@/components/ui/MindMap';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import {
  countNodes,
  outlineFromTree,
  parseOutline,
  type OutlineNode,
} from '@/lib/local/outline';
import {
  addNote,
  clearBookMap,
  deleteNote,
  getBookMap,
  listNotes,
  saveBookMap,
  type BookNote,
} from '@/lib/db/book-notes';

/**
 * 一本书的思维导图与笔记。
 *
 * 导图不用拖拽编辑器，用缩进大纲 —— 左边写，右边实时画。
 * 大纲本身就是导图的文本形态，写完结账还能整段复制走。
 */
export function BookDetail({
  open,
  onClose,
  bookKey,
  title,
  author,
  topics,
  recordId,
  onOpenRecord,
}: {
  open: boolean;
  onClose: () => void;
  bookKey: string | null;
  title: string;
  author: string;
  topics: string[];
  recordId: string | null;
  onOpenRecord: (id: string) => void;
}) {
  const { db, userId } = useStore();
  const toast = useToast();

  const [notes, setNotes] = useState<BookNote[]>([]);
  const [outline, setOutline] = useState('');
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !db || !userId || !bookKey) return;
    let alive = true;

    void (async () => {
      const [rows, map] = await Promise.all([
        listNotes(db, { userId, bookKey }),
        getBookMap(db, { userId, bookKey }),
      ]);
      if (!alive) return;
      setNotes(rows);
      setOutline(map ? outlineFromTree(map as OutlineNode) : '');
      setDraft('');
      setConfirming(null);
      setSaved(false);
    })();

    return () => {
      alive = false;
    };
  }, [open, db, userId, bookKey]);

  const tree = parseOutline(outline);
  const dirty = outline.trim().length > 0;

  async function saveMap() {
    if (!db || !userId || !bookKey) return;
    if (!tree) {
      toast.show('先在左边写一行大纲');
      return;
    }
    setBusy(true);
    try {
      await saveBookMap(db, { userId, bookKey, root: tree });
      setSaved(true);
      toast.show('导图已保存');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '导图保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeMap() {
    if (!db || !userId || !bookKey) return;
    await clearBookMap(db, { userId, bookKey });
    setOutline('');
    setSaved(false);
    toast.show('导图已清空');
  }

  function useTopics() {
    if (topics.length === 0) {
      toast.show('这本书还没有主题标签');
      return;
    }
    setOutline([title || '这本书', ...topics.map((t) => `  ${t}`)].join('\n'));
    setSaved(false);
  }

  async function addNewNote() {
    if (!db || !userId || !bookKey) return;
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    try {
      await addNote(db, { userId, bookKey, body });
      setNotes(await listNotes(db, { userId, bookKey }));
      setDraft('');
      toast.show('笔记已记下');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '笔记保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeNote(id: string) {
    if (!db || !userId) return;
    await deleteNote(db, { userId, id });
    setNotes((rows) => rows.filter((n) => n.id !== id));
    setConfirming(null);
    toast.show('笔记已删除');
  }

  return (
    <Modal
      open={open}
      title={title || '这本书'}
      sub={author}
      width={780}
      onClose={onClose}
      footer={
        <>
          <span className="hint">
            {tree ? `${countNodes(tree)} 个节点 · ${notes.length} 条笔记` : `${notes.length} 条笔记`}
          </span>
          <div className="right">
            {recordId ? (
              <button
                className="btn btn-sm"
                onClick={() => {
                  onClose();
                  onOpenRecord(recordId);
                }}
              >
                <Icon name="edit" strokeWidth={1.8} />
                原始记录
              </button>
            ) : null}
            <button className="btn btn-sm btn-primary" onClick={onClose}>
              关闭
            </button>
          </div>
        </>
      }
    >
      {/* ── 思维导图 ── */}
      <div>
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>思维导图</h3>
          <span className="sub">{tree ? `${countNodes(tree)} NODES` : 'OUTLINE'}</span>
          <div className="right" style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={useTopics}>
              用主题生成
            </button>
            {dirty ? (
              <button className="btn btn-sm" onClick={() => void removeMap()} disabled={busy}>
                清空
              </button>
            ) : null}
            <button
              className="btn btn-sm btn-primary"
              onClick={() => void saveMap()}
              disabled={busy || !tree}
            >
              {saved ? '已保存' : '保存导图'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '236px 1fr', gap: 12 }}>
          <textarea
            className="input"
            rows={9}
            value={outline}
            onChange={(e) => {
              setOutline(e.target.value);
              setSaved(false);
            }}
            placeholder={'书名\n  主题一\n    细节\n  主题二'}
            style={{
              fontFamily: 'var(--mono)',
              fontSize: 11.5,
              lineHeight: 1.75,
              resize: 'vertical',
            }}
          />
          <MindMap root={tree} emptyText="在左边写大纲，右边会实时画出来" />
        </div>

        <p style={{ marginTop: 8, fontSize: 10.5, color: 'var(--txt-3)', lineHeight: 1.7 }}>
          每行一个节点，缩进表示层级；行首的「- 」和「1. 」会被忽略。导图存在本机，不进任何模型。
        </p>
      </div>

      {/* ── 笔记 ── */}
      <div>
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>笔记</h3>
          <span className="sub">{notes.length} 条</span>
        </div>

        <textarea
          className="input"
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void addNewNote();
            }
          }}
          placeholder="读到什么、想到什么…（⌘/Ctrl + Enter 保存）"
          style={{ resize: 'vertical' }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => void addNewNote()}
            disabled={busy || !draft.trim()}
          >
            添加笔记
          </button>
        </div>

        {notes.length === 0 ? (
          <p style={{ marginTop: 4, fontSize: 11.5, color: 'var(--txt-3)' }}>
            还没有笔记。笔记跟着这本书走，不会因为改了一条记录就丢。
          </p>
        ) : (
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
            {notes.map((n) => (
              <div
                key={n.id}
                style={{
                  display: 'flex',
                  gap: 10,
                  padding: '10px 0',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>
                    {n.body}
                  </div>
                  <div
                    style={{
                      fontFamily: 'var(--mono)',
                      fontSize: 9.5,
                      color: 'var(--txt-3)',
                      marginTop: 4,
                    }}
                  >
                    {stamp(n.created_at, n.updated_at)}
                  </div>
                </div>
                {confirming === n.id ? (
                  <button
                    className="btn btn-sm"
                    style={{ height: 22, padding: '0 8px', fontSize: 10, color: 'var(--red)' }}
                    onClick={() => void removeNote(n.id)}
                  >
                    确认删
                  </button>
                ) : (
                  <button
                    aria-label="删除笔记"
                    title="删除这条笔记"
                    style={{ color: 'var(--txt-3)', alignSelf: 'flex-start', opacity: 0.7 }}
                    onClick={() => setConfirming(n.id)}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function stamp(created: string, updated: string): string {
  const at = new Date(created);
  const edited = updated && new Date(updated).getTime() - at.getTime() > 1000;
  const base = `${at.getFullYear()}.${String(at.getMonth() + 1).padStart(2, '0')}.${String(
    at.getDate(),
  ).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return edited ? `${base} · 已编辑` : base;
}