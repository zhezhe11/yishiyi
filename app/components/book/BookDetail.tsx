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
  createBookMap,
  deleteBookMap,
  deleteNote,
  listBookMaps,
  listNotes,
  renameBookMap,
  saveBookMap,
  type BookMapRow,
  type BookNote,
  type SubjectKind,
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
  kind = 'book',
}: {
  open: boolean;
  onClose: () => void;
  bookKey: string | null;
  title: string;
  author: string;
  topics: string[];
  recordId: string | null;
  onOpenRecord: (id: string) => void;
  /** 挂在哪类对象上：书（默认）还是技能 */
  kind?: SubjectKind;
}) {
  const { db, userId } = useStore();
  const toast = useToast();

  const [notes, setNotes] = useState<BookNote[]>([]);
  // 一本书可以有多张导图：maps 是清单，mapId 是当前这张
  const [maps, setMaps] = useState<BookMapRow[]>([]);
  const [mapId, setMapId] = useState<string | null>(null);
  const [mapTitle, setMapTitle] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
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
      const [rows, mapRows] = await Promise.all([
        listNotes(db, { userId, bookKey, kind }),
        listBookMaps(db, { userId, bookKey, kind }),
      ]);
      if (!alive) return;
      const first = mapRows[0] ?? null;
      setNotes(rows);
      setMaps(mapRows);
      setMapId(first?.id ?? null);
      setMapTitle(first?.title ?? '');
      setTree(first?.root ?? null);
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
  }, [open, db, userId, bookKey, kind]);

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
      if (mapId) {
        await saveBookMap(db, { userId, mapId, root: tree });
        if (mapTitle.trim()) await renameBookMap(db, { userId, mapId, title: mapTitle });
      } else {
        const { id } = await createBookMap(db, {
          userId,
          bookKey,
          kind,
          title: mapTitle.trim() || '导图',
          root: tree,
        });
        setMapId(id);
      }
      setMaps(await listBookMaps(db, { userId, bookKey, kind }));
      setSaved(true);
      toast.show('导图已保存');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '导图保存失败');
    } finally {
      setBusy(false);
    }
  }

  /** 切到另一张导图 —— 未保存的改动不保留，切之前提示过 */
  function selectMap(id: string) {
    const row = maps.find((m) => m.id === id);
    if (!row) return;
    setMapId(row.id);
    setMapTitle(row.title);
    setTree(row.root);
    setPast([]);
    setFuture([]);
    setSelectedPath(null);
    setOnlyNode(false);
    setSaved(true);
    setMapRev((n) => n + 1);
  }

  /** 新建一张空白导图（还没落库，保存后才写） */
  function newMap() {
    setMapId(null);
    setMapTitle(`导图 ${maps.length + 1}`);
    setTree({ name: title || '这本书' });
    setPast([]);
    setFuture([]);
    setSelectedPath(null);
    setSaved(false);
    setMapRev((n) => n + 1);
  }

  async function removeMap() {
    if (!db || !userId || !bookKey) return;
    if (mapId) await deleteBookMap(db, { userId, mapId });
    const rows = await listBookMaps(db, { userId, bookKey, kind });
    const first = rows[0] ?? null;
    setMaps(rows);
    setMapId(first?.id ?? null);
    setMapTitle(first?.title ?? '');
    setTree(first?.root ?? null);
    setPast([]);
    setFuture([]);
    setSelectedPath(null);
    setOnlyNode(false);
    setSaved(false);
    setMapRev((n) => n + 1);
    toast.show(mapId ? '导图已删除' : '已清空');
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
      await addNote(db, {
        userId,
        bookKey,
        kind,
        body,
        mapId: selectedName ? mapId : null,
        nodeName: selectedName,
      });
      setNotes(await listNotes(db, { userId, bookKey, kind }));
      setDraft('');
      toast.show(selectedName ? `已记到「${selectedName}」` : '笔记已记下');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '笔记保存失败');
    } finally {
      setBusy(false);
    }
  }

  /** 目录里点一条笔记：滚到它，闪一下 */
  function scrollToNote(id: string) {
    const el = document.getElementById(`book-note-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    window.setTimeout(() => el.classList.remove('flash'), 1200);
  }

  function scrollToComposer() {
    document.getElementById('book-note-composer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
      <div className="book-layout">
        {/* ── 目录：这本书的导图与笔记都从这里管 ── */}
        <aside className="book-toc">
          <div className="book-toc-h">
            思维导图 <span>{maps.length}</span>
          </div>
          <div className="book-toc-list">
            {maps.map((m) => (
              <button
                key={m.id}
                className={`book-toc-item${m.id === mapId ? ' on' : ''}`}
                onClick={() => selectMap(m.id)}
                title={`${countNodes(m.root)} 个节点`}
              >
                <Icon name="timeline" size={12} strokeWidth={1.8} />
                <span>{m.title}</span>
              </button>
            ))}
            {!mapId && tree ? (
              <div className="book-toc-item on">
                <Icon name="timeline" size={12} strokeWidth={1.8} />
                <span>未保存的新导图</span>
              </div>
            ) : null}
            <button className="book-toc-add" onClick={newMap}>
              ＋ 新建导图
            </button>
          </div>

          <div className="book-toc-h">
            笔记 <span>{notes.length}</span>
          </div>
          <div className="book-toc-list">
            {notes.slice(0, 40).map((n) => (
              <button
                key={n.id}
                className="book-toc-item note"
                onClick={() => scrollToNote(n.id)}
                title={n.body}
              >
                <span>{firstLine(n.body)}</span>
              </button>
            ))}
            {notes.length === 0 ? (
              <div className="book-toc-empty">还没有笔记</div>
            ) : null}
            <button className="book-toc-add" onClick={() => scrollToComposer()}>
              ＋ 写笔记
            </button>
          </div>
        </aside>

        <div className="book-main">
      {/* ── 思维导图 ── */}
      <div>
        <div className="card-h" style={{ marginBottom: 10 }}>
          <h3>思维导图</h3>
          <span className="sub">{mapId ? mapTitle : '未保存'}</span>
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
            {kind === 'book' ? (
              <button className="btn btn-sm" onClick={useTopics}>
                用主题生成
              </button>
            ) : null}
            <button
              className="btn btn-sm"
              onClick={() => setRenaming(mapTitle || '导图')}
              disabled={!tree}
            >
              改名
            </button>
            {dirty ? (
              <button className="btn btn-sm" onClick={() => void removeMap()} disabled={busy}>
                {mapId ? '删除导图' : '清空'}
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
          notesOf={(name) =>
            notes
              .filter((n) => n.node_name === name && (!mapId || n.map_id === mapId || !n.map_id))
              .map((n) => ({ id: n.id, title: firstLine(n.body) }))
          }
          onOpenNote={scrollToNote}
          emptyText="点「新建导图」或从 Markdown 导入"
        />

        <p style={{ marginTop: 8, fontSize: 11, color: 'var(--txt-3)', lineHeight: 1.7 }}>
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
          id="book-note-composer"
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
          <p style={{ marginTop: 4, fontSize: 12, color: 'var(--txt-3)' }}>
            {onlyNode && selectedName
              ? `「${selectedName}」下面还没有笔记。`
              : '还没有笔记。选一个导图节点再写，这条笔记就会挂到它下面。'}
          </p>
        ) : (
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
            {visibleNotes.map((n) => (
              <div
                key={n.id}
                id={`book-note-${n.id}`}
                style={{
                  display: 'flex',
                  gap: 10,
                  padding: '10px 0',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>
                    {n.body}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontFamily: 'var(--mono)',
                      fontSize: 11,
                      color: 'var(--txt-3)',
                      marginTop: 4,
                    }}
                  >
                    {n.node_name ? (
                      <button
                        className="note-node-chip"
                        title={
                          maps.length > 1
                            ? `在「${maps.find((m) => m.id === n.map_id)?.title ?? '导图'}」里`
                            : '在导图里定位这个节点'
                        }
                        onClick={() => {
                          // 笔记可能挂在这本书的另一张导图上 —— 先切过去再找节点
                          const targetMap = n.map_id ? maps.find((m) => m.id === n.map_id) : null;
                          const treeToUse = targetMap ? targetMap.root : tree;
                          if (!treeToUse) {
                            toast.show('导图里已经找不到这个节点了');
                            return;
                          }
                          if (targetMap && targetMap.id !== mapId) selectMap(targetMap.id);

                          const p = findPathByName(treeToUse, n.node_name!);
                          if (p) {
                            setSelectedPath(p);
                            setOnlyNode(false);
                          } else {
                            toast.show('导图里已经找不到这个节点了');
                          }
                        }}
                      >
                        ↳{' '}
                        {maps.length > 1 && n.map_id
                          ? `${maps.find((m) => m.id === n.map_id)?.title ?? '导图'} / `
                          : ''}
                        {n.node_name}
                      </button>
                    ) : null}
                    <span>{stamp(n.created_at, n.updated_at)}</span>
                  </div>
                </div>
                {confirming === n.id ? (
                  <button
                    className="btn btn-sm"
                    style={{ height: 22, padding: '0 8px', fontSize: 11, color: 'var(--red)' }}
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
        </div>
      </div>
    </Modal>

    <Modal
      open={renaming !== null}
      title="给导图起个名字"
      width={420}
      onClose={() => setRenaming(null)}
      footer={
        <>
          <span className="hint">保存后生效</span>
          <div className="right">
            <button className="btn btn-sm" onClick={() => setRenaming(null)}>
              取消
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                const next = (renaming ?? '').trim() || '导图';
                setMapTitle(next);
                if (db && userId && mapId) void renameBookMap(db, { userId, mapId, title: next }).then(async () => {
                  if (bookKey) setMaps(await listBookMaps(db, { userId, bookKey, kind }));
                });
                setRenaming(null);
                toast.show('已改名');
              }}
            >
              确定
            </button>
          </div>
        </>
      }
    >
      <input
        className="input"
        value={renaming ?? ''}
        onChange={(e) => setRenaming(e.target.value)}
        placeholder="比如：主线、人物关系、概念图"
      />
    </Modal>

    <Modal
      open={mdOpen}
      title="导入 Markdown"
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
        style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 12 }}
        placeholder={'# 原则\n## 第一部分\n- 拥抱现实\n  - 痛苦 + 反思 = 进步\n## 第二部分\n- 五步流程'}
        value={mdText}
        onChange={(e) => setMdText(e.target.value)}
      />
    </Modal>
    </>
  );
}

/** 目录里显示的笔记首行 */
function firstLine(body: string): string {
  const line = body.split('\n').find((l) => l.trim()) ?? body;
  const t = line.trim();
  return t.length > 16 ? `${t.slice(0, 16)}…` : t;
}

function stamp(created: string, updated: string): string {
  const at = new Date(created);
  const edited = updated && new Date(updated).getTime() - at.getTime() > 1000;
  const base = `${at.getFullYear()}.${String(at.getMonth() + 1).padStart(2, '0')}.${String(
    at.getDate(),
  ).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return edited ? `${base} · 已编辑` : base;
}