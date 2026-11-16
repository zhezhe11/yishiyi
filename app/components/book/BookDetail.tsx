'use client';

import { useCallback, useEffect, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { MindMapEditor } from '@/components/ui/MindMapEditor';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import type { TreeNode } from '@/lib/mindmap/layout';
import { findPathByName, nodeAt, type Path } from '@/lib/mindmap/tree';
import { countNodes, parseMarkdownTree, treeToMarkdown } from '@/lib/mindmap/markdown';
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
 * 导图在图上直接编辑：拖到另一个节点上就是它的子节点，双击改名。
 * 也支持贴一段 Markdown 生成 —— 从别处整理好的笔记能直接倒进来。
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
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [mdOpen, setMdOpen] = useState(false);
  const [mdText, setMdText] = useState('');
  const [selectedPath, setSelectedPath] = useState<Path | null>(null);
  const [onlyNode, setOnlyNode] = useState(false);
  // 导图的撤销栈
  const [past, setPast] = useState<TreeNode[]>([]);
  const [future, setFuture] = useState<TreeNode[]>([]);
  // 换过整棵树（导入 / 主题生成）时重挂编辑器，好让它重新适配视图
  const [mapRev, setMapRev] = useState(0);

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
      setTree((map as TreeNode | null) ?? null);
      setDraft('');
      setConfirming(null);
      setSaved(false);
      setMdOpen(false);
      setMdText('');
      setSelectedPath(null);
      setOnlyNode(false);
      setPast([]);
      setFuture([]);
      setMapRev(0);
    })();

    return () => {
      alive = false;
    };
  }, [open, db, userId, bookKey]);

  const dirty = tree !== null;

  const selectedName = selectedPath && tree ? nodeAt(tree, selectedPath)?.name ?? null : null;

  // 只看选中节点的笔记
  const visibleNotes = onlyNode && selectedName
    ? notes.filter((n) => n.node_name === selectedName)
    : notes;

  function changeTree(next: TreeNode) {
    setPast((p) => (tree ? [...p.slice(-49), tree] : p));
    setFuture([]);
    setTree(next);
    setSaved(false);
  }

  const undo = useCallback(() => {
    if (past.length === 0) return;
    setFuture((f) => (tree ? [tree, ...f].slice(0, 50) : f));
    setTree(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
    setSaved(false);
  }, [past, tree]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    setPast((p) => (tree ? [...p.slice(-49), tree] : p));
    setTree(future[0]);
    setFuture((f) => f.slice(1));
    setSaved(false);
  }, [future, tree]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (k === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, undo, redo]);


  async function saveMap() {
    if (!db || !userId || !bookKey) return;
    if (!tree) {
      toast.show('先建一个根节点');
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
    setTree(null);
    setSaved(false);
    toast.show('导图已清空');
  }

  function useTopics() {
    if (topics.length === 0) {
      toast.show('这本书还没有主题标签');
      return;
    }
    changeTree({
      name: title || '这本书',
      children: topics.map((t) => ({ name: t })),
    });
    setMapRev((n) => n + 1);
  }

  function importMarkdown() {
    const parsed = parseMarkdownTree(mdText);
    if (!parsed) {
      toast.show('没解析出内容 —— 需要标题或列表');
      return;
    }
    changeTree(parsed);
    setMapRev((n) => n + 1);
    setMdOpen(false);
    setMdText('');
    toast.show(`导入 ${countNodes(parsed)} 个节点`);
  }

  async function exportMarkdown() {
    const text = treeToMarkdown(tree);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.show('Markdown 已复制到剪贴板');
    } catch {
      setMdText(text);
      setMdOpen(true);
      toast.show('复制不了，已把内容放到编辑框里');
    }
  }

  async function addNewNote() {
    if (!db || !userId || !bookKey) return;
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    try {
      // 选中了导图节点，这条笔记就挂在它下面
      await addNote(db, { userId, bookKey, body, nodeName: selectedName });
      setNotes(await listNotes(db, { userId, bookKey }));
      setDraft('');
      toast.show(selectedName ? `已记到「${selectedName}」` : '笔记已记下');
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
    <>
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
          <span className="sub">{tree ? `${countNodes(tree)} NODES` : 'EMPTY'}</span>
        </div>

        <div className="mm-toolbar" style={{ marginBottom: 8 }}>
          <span className="mm-tip">{tree ? `${countNodes(tree)} 个节点` : '还没有导图'}</span>
          <div className="mm-actions">
            <button
              className="btn btn-sm"
              onClick={undo}
              disabled={past.length === 0}
              title="撤销（Ctrl/Cmd + Z）"
            >
              ↶
            </button>
            <button
              className="btn btn-sm"
              onClick={redo}
              disabled={future.length === 0}
              title="重做（Ctrl/Cmd + Shift + Z）"
            >
              ↷
            </button>
            <button className="btn btn-sm" onClick={() => setMdOpen(true)}>
              导入 Markdown
            </button>
            <button className="btn btn-sm" onClick={() => void exportMarkdown()} disabled={!tree}>
              导出 Markdown
            </button>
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

        <MindMapEditor
          key={mapRev}
          root={tree}
          onChange={changeTree}
          selectedPath={selectedPath}
          onSelect={setSelectedPath}
          emptyText="点「新建导图」或从 Markdown 导入"
        />

        <p style={{ marginTop: 8, fontSize: 10.5, color: 'var(--txt-3)', lineHeight: 1.7 }}>
          拖一个节点到另一个节点上，它就是那个节点的子节点；双击改名。
          Markdown 认标题与列表两种写法。
        </p>
      </div>

      {/* ── 笔记 ── */}
      <div>
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>笔记</h3>
          <span className="sub">
            {onlyNode && selectedName
              ? `${visibleNotes.length} / ${notes.length} 条`
              : `${notes.length} 条`}
          </span>
          {selectedName ? (
            <div className="right">
              <label className="check-inline">
                <input
                  type="checkbox"
                  checked={onlyNode}
                  onChange={(e) => setOnlyNode(e.target.checked)}
                />
                只看「{selectedName}」
              </label>
            </div>
          ) : null}
        </div>

        {selectedName ? (
          <div className="note-target">
            这条要记到导图的「{selectedName}」下面
            <button
              aria-label="不挂节点"
              onClick={() => setSelectedPath(null)}
              className="note-target-x"
            >
              ×
            </button>
          </div>
        ) : null}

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

        {visibleNotes.length === 0 ? (
          <p style={{ marginTop: 4, fontSize: 11.5, color: 'var(--txt-3)' }}>
            {onlyNode && selectedName
              ? `「${selectedName}」下面还没有笔记。`
              : '还没有笔记。选一个导图节点再写，这条笔记就会挂到它下面。'}
          </p>
        ) : (
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
            {visibleNotes.map((n) => (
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
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontFamily: 'var(--mono)',
                      fontSize: 9.5,
                      color: 'var(--txt-3)',
                      marginTop: 4,
                    }}
                  >
                    {n.node_name ? (
                      <button
                        className="note-node-chip"
                        onClick={() => {
                          if (!tree) return;
                          const p = findPathByName(tree, n.node_name!);
                          if (p) {
                            setSelectedPath(p);
                            setOnlyNode(false);
                          } else {
                            toast.show('导图里已经找不到这个节点了');
                          }
                        }}
                      >
                        ↳ {n.node_name}
                      </button>
                    ) : null}
                    <span>{stamp(n.created_at, n.updated_at)}</span>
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

    <Modal
      open={mdOpen}
      title="导入 Markdown"
      sub="MARKDOWN"
      width={620}
      onClose={() => setMdOpen(false)}
      footer={
        <>
          <span className="hint">认标题与列表两种写法</span>
          <div className="right">
            <button className="btn btn-sm" onClick={() => setMdOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={importMarkdown}
              disabled={!mdText.trim()}
            >
              导入
            </button>
          </div>
        </>
      }
    >
      <p style={{ fontSize: 12, color: 'var(--txt-3)', lineHeight: 1.8, marginBottom: 10 }}>
        贴一段 Markdown 进来：用标题（<code>#</code>）或列表（<code>-</code>）表示层级都行。
        链接只留文字，强调符号会被去掉。导入会替换当前导图。
      </p>
      <textarea
        className="input"
        rows={12}
        style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 11.5 }}
        placeholder={'# 原则\n## 第一部分\n- 拥抱现实\n  - 痛苦 + 反思 = 进步\n## 第二部分\n- 五步流程'}
        value={mdText}
        onChange={(e) => setMdText(e.target.value)}
      />
    </Modal>
    </>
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