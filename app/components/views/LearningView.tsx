'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { MindMapEditor } from '@/components/ui/MindMapEditor';
import { parseMarkdownTree, treeToMarkdown } from '@/lib/mindmap/markdown';
import type { TreeNode } from '@/lib/mindmap/layout';
import { getLearningMap, saveLearningMap } from '@/lib/db/learning-map';
import { useAsyncData } from '@/lib/local/use-async';
import { SkillNetwork, type SkillEdge, type SkillNode } from '@/components/charts/SkillNetwork';
import { QuickAdd } from '@/components/ui/QuickAdd';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useRecordDetail } from '@/components/record/RecordDetail';
import {
  byDomain,
  newestFirst,
  num,
  occurredAt,
  payloadOf,
  relativeTime,
  str,
  sumBy,
} from '@/lib/local/derive';
import { SKILL_CATEGORY } from '@/lib/local/presentation';
import type { RecordRow } from '@/lib/db/records';

type Tab = 'records' | 'skills';

export default function LearningView() {
  const { records, status, db, userId } = useStore();
  const { open } = useRecordDetail();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('records');
  const [adding, setAdding] = useState(false);

  // 学习导图：和书本一样是可编辑画布，存库
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [past, setPast] = useState<TreeNode[]>([]);
  const [future, setFuture] = useState<TreeNode[]>([]);
  const [saved, setSaved] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mdOpen, setMdOpen] = useState(false);
  const [mdText, setMdText] = useState('');

  const { data: stored } = useAsyncData<{ map: TreeNode | null } | null>(
    `learning-map:${userId ?? ''}`,
    async () => (db && userId ? { map: await getLearningMap(db, { userId }) } : null),
  );

  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (!stored || seeded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 从 IndexedDB 读回上次存的导图
    setTree(stored.map);
    setSeeded(true);
  }, [stored, seeded]);

  // 总览页的「我的技能」卡片带 ?tab=skills 进来，挂载时读一次
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 只在挂载时同步一次 URL，之后由用户点击控制
    if (q.get('tab') === 'skills') setTab('skills');
  }, []);

  const view = useMemo(
    () => (status === 'ready' ? buildView(records) : null),
    [records, status],
  );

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
  }, [undo, redo]);

  if (!view) return <Loading />;

  function changeTree(next: TreeNode) {
    setPast((p) => (tree ? [...p.slice(-49), tree] : p));
    setFuture([]);
    setTree(next);
    setSaved(false);
  }

  async function saveMap() {
    if (!db || !userId || !tree) return;
    setBusy(true);
    try {
      await saveLearningMap(db, { userId, root: tree });
      setSaved(true);
      toast.show('导图已保存');
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '导图保存失败');
    } finally {
      setBusy(false);
    }
  }

  /** 从学习记录的 topicPath 拼出一棵树，塞进编辑器当起点 */
  function generateFromRecords() {
    if (!view) return;
    changeTree(view.topicRoot);
    toast.show('已从学习记录生成，可以接着改');
  }

  function importMarkdown() {
    const parsed = parseMarkdownTree(mdText);
    if (!parsed) {
      toast.show('没解析出内容 —— 需要标题或列表');
      return;
    }
    changeTree(parsed);
    setMdOpen(false);
    setMdText('');
    toast.show('已导入');
  }

  async function exportMarkdown() {
    const text = treeToMarkdown(tree);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.show('Markdown 已复制，可直接发给 AI');
    } catch {
      setMdText(text);
      setMdOpen(true);
      toast.show('复制不了，已把内容放到编辑框里');
    }
  }

  return (
    <>
      <div className="view-tools"><button className="btn" onClick={() => setAdding(true)}>
            + 记一笔学习
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setTab(tab === 'skills' ? 'records' : 'skills')}
          >
            <Icon name={tab === 'skills' ? 'bookOpen' : 'sparkle'} strokeWidth={1.8} />
            {tab === 'skills' ? '看学习记录' : '看我的技能'}
          </button></div>

      <div className="tabs">
        <button
          className={tab === 'records' ? 'on' : ''}
          onClick={() => setTab('records')}
        >
          学习记录 <span className="num">{view.practices.length}</span>
        </button>
        <button
          className={tab === 'skills' ? 'on' : ''}
          onClick={() => setTab('skills')}
        >
          我的技能 <span className="num">{view.skills.length}</span>
        </button>
      </div>

      {tab === 'records' ? (
        <div className="cols-2">
          <div className="card pad" style={{ padding: '16px 20px' }}>
            <div className="card-h">
              <h3>最近记录</h3>
              <span className="sub">SORT · DATE DESC</span>
            </div>
            <div className="acts" style={{ margin: '0 -6px' }}>
              {view.practices.length === 0 ? (
                <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>还没有学习记录。</p>
              ) : (
                view.practices.slice(0, 8).map((r) => {
                  const p = payloadOf(r);
                  const progress = num(p, 'progress');
                  const minutes = num(p, 'durationMin');
                  return (
                    <div className="rec" key={r.id} onClick={() => open(r.id)} style={{ cursor: 'pointer' }}>
                      <div className="rec-date">
                        <b>{occurredAt(r).getDate()}</b>
                        {occurredAt(r).getMonth() + 1}月
                      </div>
                      <div className="rec-body">
                        <div className="rec-title">{r.title ?? str(p, 'name')}</div>
                        {r.note ? <div className="rec-note">{r.note}</div> : null}
                        <div className="rec-meta">
                          {str(p, 'topicPath') ? (
                            <span className="badge b-blue">{str(p, 'topicPath')}</span>
                          ) : null}
                          {minutes ? <span>{minutes} MIN</span> : null}
                          {progress !== null ? <span>进度 {progress}%</span> : null}
                        </div>
                        {progress !== null ? (
                          <div className="progress-line" style={{ marginTop: 8 }}>
                            <i style={{ width: `${Math.min(100, progress)}%` }} />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="card pad">
            <div className="card-h" style={{ marginBottom: 10 }}>
              <h3>思维导图</h3>
              <span className="sub">{tree ? `${countNodes(tree)} NODES` : 'EMPTY'}</span>
            </div>

            <div className="mm-toolbar" style={{ marginBottom: 8 }}>
              <span className="mm-tip">{saved ? '已保存' : '有改动没保存'}</span>
              <div className="mm-actions">
                <button className="btn btn-sm" onClick={undo} disabled={past.length === 0} title="撤销（Ctrl/Cmd + Z）">
                  ↶
                </button>
                <button className="btn btn-sm" onClick={redo} disabled={future.length === 0} title="重做（Ctrl/Cmd + Shift + Z）">
                  ↷
                </button>
                <button className="btn btn-sm" onClick={generateFromRecords}>
                  从记录生成
                </button>
                <button className="btn btn-sm" onClick={() => setMdOpen(true)}>
                  导入 Markdown
                </button>
                <button className="btn btn-sm" onClick={() => void exportMarkdown()} disabled={!tree}>
                  导出 Markdown
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => void saveMap()}
                  disabled={busy || !tree}
                >
                  保存
                </button>
              </div>
            </div>

            <MindMapEditor
              root={tree}
              onChange={changeTree}
              emptyText="新建一张，或从学习记录生成"
            />

            <div className="ai-bar">
              <span className="lab">AI CHANNEL</span>
              <button
                className="btn btn-sm"
                onClick={() => void exportMarkdown()}
                disabled={!tree}
              >
                <Icon name="copy" strokeWidth={1.8} />
                复制为 Markdown
              </button>
              <span style={{ marginLeft: 'auto', color: 'var(--txt-3)', fontSize: 11 }}>
                {view.totalMinutes} 分钟 · 近 30 天 {view.last30Minutes}
              </span>
            </div>
          </div>

        </div>
      ) : (
        <>
          <div className="card pad" style={{ marginBottom: 14 }}>
            <div className="card-h">
              <h3>技能网络</h3>
              <span className="sub">SKILL GRAPH</span>
              <div className="right">
                <span className="badge b-gray">
                  {view.graphNodes.length} 项 · {view.graphEdges.length} 条关系
                </span>
              </div>
            </div>
            <SkillNetwork nodes={view.graphNodes} edges={view.graphEdges} />
          </div>

          <div className="cols-2b">
          {view.skills.map((s) => (
            <div className="skill" key={s.name}>
              <div className="skill-h">
                <h4>{s.name}</h4>
                <span className={`badge ${s.category === 'hard' ? 'b-blue' : 'b-purple'}`}>
                  {SKILL_CATEGORY[s.category] ?? '技能'}
                </span>
                <div className="lvl">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <i key={i} className={i <= s.level ? 'on' : ''} />
                  ))}
                  <span>{levelLabel(s.level)}</span>
                </div>
              </div>
              <div className="path">
                <div className="p now">
                  <div className="k">现状</div>
                  <div className="v">{s.now || '—'}</div>
                </div>
                <div className="arrow">›</div>
                <div className="p next">
                  <div className="k">最近一次</div>
                  <div className="v">{s.lastTitle || '—'}</div>
                </div>
                <div className="arrow">›</div>
                <div className="p goal">
                  <div className="k">累计投入</div>
                  <div className="v">{s.minutes} 分钟</div>
                </div>
              </div>
              <div className="skill-f">
                <span>{s.count} 条记录</span>
                <span>·</span>
                <span>
                  {s.lastAt ? relativeTime(s.lastAt) : '—'}
                </span>
                <div className="right">
                  <span className="badge b-gray">
                    {s.evidence} 条证据
                  </span>
                </div>
              </div>
            </div>
          ))}

          <div
            className="skill"
            style={{
              borderStyle: 'dashed',
              background: 'transparent',
              display: 'grid',
              placeItems: 'center',
              minHeight: 200,
            }}
          >
            <button
              onClick={() => setAdding(true)}
              style={{
                color: 'var(--txt-3)',
                fontSize: 12.5,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  border: '1px dashed var(--line-2)',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 16,
                }}
              >
                +
              </span>
              添加一项技能
            </button>
          </div>
          </div>
        </>
      )}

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
          贴一段 Markdown：用标题（<code>#</code>）或列表（<code>-</code>）表示层级都行。
          导入会替换当前导图。
        </p>
        <textarea
          className="input"
          rows={12}
          style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 11.5 }}
          placeholder="贴一段 Markdown，例如 # 书名 / ## 章节 / - 要点"
          value={mdText}
          onChange={(e) => setMdText(e.target.value)}
        />
      </Modal>

      <QuickAdd open={adding} onClose={() => setAdding(false)} initialDomain="skill" />
    </>
  );
}

/* ------------------------------------------------------------------ */

function levelLabel(level: number): string {
  return ['', '入门', '熟悉', '熟练', '精通', '专家'][level] ?? '入门';
}

function buildView(records: RecordRow[]) {
  const skill = byDomain(records, 'skill');
  const practices = newestFirst(skill.filter((r) => r.kind === 'skill_practice'));
  const levels = skill.filter((r) => r.kind === 'skill_level');

  const byName = new Map<string, RecordRow[]>();
  for (const r of practices) {
    const name = str(payloadOf(r), 'name') ?? '未归类';
    const list = byName.get(name) ?? [];
    list.push(r);
    byName.set(name, list);
  }

  const latestLevel = new Map<string, number>();
  for (const r of levels) {
    const name = str(payloadOf(r), 'name');
    const lv = num(payloadOf(r), 'level');
    if (name && lv !== null) latestLevel.set(name, Math.max(latestLevel.get(name) ?? 0, lv));
  }

  const skills = [...byName.entries()]
    .map(([name, list]) => {
      const sorted = newestFirst(list);
      const last = sorted[0];
      const p = payloadOf(last);
      return {
        name,
        category: str(p, 'category') ?? 'hard',
        level: latestLevel.get(name) ?? num(p, 'level') ?? 3,
        now: str(p, 'topicPath') ?? '',
        parent: (str(p, 'topicPath') ?? '').split(/s*[>›/·]s*/).slice(0, -1).join(' > '),
        lastTitle: last.title ?? '',
        minutes: Math.round(sumBy(list, (r) => num(payloadOf(r), 'durationMin'))),
        count: list.length,
        lastAt: occurredAt(last),
        evidence: (p.evidence as unknown[] | undefined)?.length ?? 0,
      };
    })
    .sort((a, b) => b.minutes - a.minutes);

  const graphNodes: SkillNode[] = skills.map((s) => ({
    id: s.name,
    label: s.name,
    weight: s.minutes,
    level: s.level,
    category: s.category,
  }));
  const graphEdges: SkillEdge[] = [];
  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      const a = skills[i];
      const b = skills[j];
      if (!a.parent || !b.parent) continue;
      if (a.parent === b.parent) {
        // 同一个二级主题下 → 强关系
        graphEdges.push({ a: a.name, b: b.name, weight: 1 });
      } else if (topSegment(a.parent) === topSegment(b.parent)) {
        // 同属「技术」「职业」这类一级主题 → 弱关系
        graphEdges.push({ a: a.name, b: b.name, weight: 0.35 });
      }
    }
  }

  const topicRoot = buildTopicTree(practices);
  const topicText = (topicRoot.children?.length ?? 0) > 0 ? treeToMarkdown(topicRoot) : '';
  const topicNodes = countNodes(topicRoot);

  const last30 = practices.filter(
    (r) => occurredAt(r).getTime() > Date.now() - 30 * 86_400_000,
  );

  return {
    practices,
    skills,
    graphNodes,
    graphEdges,
    topicRoot,
    topicText,
    topicNodes,
    totalMinutes: Math.round(
      sumBy(practices, (r) => num(payloadOf(r), 'durationMin')),
    ),
    last30Minutes: Math.round(
      sumBy(last30, (r) => num(payloadOf(r), 'durationMin')),
    ),
  };
}

/** 把「技术 > 后端 > Rust」这类路径拼成一棵树 */
function buildTopicTree(practices: RecordRow[]): TreeNode {
  const root: TreeNode = { name: '我的学习', children: [] };

  const insert = (segments: string[]) => {
    let cursor = root;
    for (const seg of segments) {
      cursor.children ??= [];
      let next = cursor.children.find((c) => c.name === seg);
      if (!next) {
        next = { name: seg, children: [] };
        cursor.children.push(next);
      }
      cursor = next;
    }
  };

  for (const r of practices) {
    const path = str(payloadOf(r), 'topicPath');
    const segments = (path ?? str(payloadOf(r), 'name') ?? '未分类')
      .split(/\s*[>›/·]\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (segments.length > 0) insert(segments);
  }

  // 去掉最后一级的空 children，让叶子看起来干净
  const prune = (n: TreeNode) => {
    if (!n.children || n.children.length === 0) {
      delete n.children;
      return;
    }
    n.children.forEach(prune);
  };
  prune(root);

  return root;
}

function topSegment(parent: string): string {
  return parent.split(/s*[>›/·]s*/)[0] ?? parent;
}

function countNodes(n: TreeNode): number {
  return 1 + (n.children ?? []).reduce((acc, c) => acc + countNodes(c), 0);
}

function Loading() {
  return (
    <div className="page-head">
      <div>
        <h1>学习</h1>
        <p>正在打开数据库…</p>
      </div>
    </div>
  );
}