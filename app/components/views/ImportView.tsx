'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import {
  commitImport,
  fileFingerprint,
  genericCsvImporter,
  githubImporter,
  importFromGitHub,
  parseCsvTable,
  parseGenericCsv,
  parseYishiyiJson,
  suggestMapping,
  yishiyiJsonImporter,
  type ColumnMapping,
  type ImportResult,
} from '@/lib/import';
import { policyOf } from '@/lib/sensitivity/policy';
import type { Domain } from '@/lib/domain/types';

type Tab = 'csv' | 'github' | 'backup';

const CSV_DOMAINS: Domain[] = [
  'sport', 'body', 'state', 'skill', 'reading', 'geo',
  'trend', 'finance', 'social', 'goal', 'work', 'stage',
];

export default function ImportView() {
  const { status, db, userId, refresh } = useStore();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('csv');
  const [busy, setBusy] = useState(false);

  /* ── CSV ── */
  const [csvText, setCsvText] = useState('');
  const [domain, setDomain] = useState<Domain>('sport');
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);

  const table = useMemo(
    () => (csvText.trim() ? parseCsvTable(csvText) : null),
    [csvText],
  );

  const activeMapping = useMemo(() => {
    if (!table) return null;
    if (mapping && mapping.domain === domain) return mapping;
    return suggestMapping(table, domain);
  }, [table, mapping, domain]);

  const parsed = useMemo(() => {
    if (!csvText || !activeMapping) return null;
    try {
      return parseGenericCsv({ text: csvText, mapping: activeMapping });
    } catch {
      return null;
    }
  }, [csvText, activeMapping]);

  /* ── 壹时一导出包（换设备 / 换域名后搬数据） ── */
  const [backupText, setBackupText] = useState('');

  const backup = useMemo(() => {
    if (!backupText.trim()) return null;
    try {
      return parseYishiyiJson(backupText);
    } catch {
      return null;
    }
  }, [backupText]);

  async function pickBackup(file: File) {
    setBackupText(await file.text());
  }

  /* ── GitHub ── */
  const [token, setToken] = useState('');
  const [maxRepos, setMaxRepos] = useState('20');
  const [gh, setGh] = useState<ImportResult | null>(null);

  async function pickFile(file: File) {
    const text = await file.text();
    setCsvText(text);
    setMapping(null);
  }

  async function runGitHub() {
    if (!token.trim()) {
      toast.show('先填一个 GitHub Token');
      return;
    }
    setBusy(true);
    try {
      const result = await importFromGitHub({
        token: token.trim(),
        maxRepos: Number(maxRepos) || 20,
      });
      setGh(result);
      toast.show(
        result.stats.imported === 0
          ? '没有拉到可导入的仓库'
          : `拉到 ${result.stats.imported} 个仓库`,
      );
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '拉取失败');
    } finally {
      setBusy(false);
    }
  }

  async function submit(result: ImportResult | null, importerId: string, importerName: string, baseLevel: 'S1' | 'S3', fileName?: string, hash?: string) {
    if (!db || !userId || !result) return;
    setBusy(true);
    try {
      const committed = await commitImport({
        db,
        userId,
        importerId,
        importerName,
        baseLevel,
        result,
        fileName,
        fileHash: hash,
      });
      if (committed.duplicateFile) {
        toast.show('这个文件之前已经导入过了');
      } else {
        toast.show(`导入完成：新增 ${committed.imported} 条，跳过 ${committed.skipped} 条`);
      }
      await refresh();
      setGh(null);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '导入失败');
    } finally {
      setBusy(false);
    }
  }

  if (status !== 'ready') {
    return (
      <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        正在打开数据库…
      </div>
    );
  }

  return (
    <>
      

      <div className="tabs">
        <button className={tab === 'csv' ? 'on' : ''} onClick={() => setTab('csv')}>
          通用 CSV
        </button>
        <button className={tab === 'github' ? 'on' : ''} onClick={() => setTab('github')}>
          GitHub
        </button>
        <button className={tab === 'backup' ? 'on' : ''} onClick={() => setTab('backup')}>
          导出包
        </button>
      </div>

      {tab === 'csv' ? (
        <>
          <div className="cols-2">
            <div className="card pad">
              <div className="card-h">
                <h3>数据</h3>
                <span className="sub">CSV</span>
                <div className="right">
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    选择文件
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void pickFile(f);
                      }}
                    />
                  </label>
                </div>
              </div>

              <textarea
                className="input"
                rows={8}
                style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 11.5 }}
                placeholder={'日期,运动类型,距离,时长\n2026-10-30,跑步,5,32'}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setMapping(null);
                }}
              />

              {table ? (
                <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 8 }}>
                  {table.header.length} 列 · {table.rows.length} 行
                </div>
              ) : null}
            </div>

            <div className="card pad">
              <div className="card-h">
                <h3>映射</h3>
                <span className="sub">COLUMNS</span>
              </div>

              <div className="row-2">
                <div>
                  <div className="field-l">导入到</div>
                  <select
                    className="input"
                    value={domain}
                    onChange={(e) => {
                      setDomain(e.target.value as Domain);
                      setMapping(null);
                    }}
                  >
                    {CSV_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="field-l">时间列</div>
                  <select
                    className="input"
                    value={activeMapping?.dateColumn ?? ''}
                    onChange={(e) =>
                      activeMapping &&
                      setMapping({ ...activeMapping, dateColumn: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {(table?.header ?? []).map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field-l" style={{ marginTop: 12 }}>
                字段映射
              </div>
              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                {policyOf(domain).fields
                  .filter((f) => !f.freeTextCarrier)
                  .map((f) => (
                    <div
                      key={f.path}
                      style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}
                    >
                      <span style={{ width: 96, fontSize: 12 }}>{f.path}</span>
                      <select
                        className="input"
                        style={{ flex: 1 }}
                        value={activeMapping?.fields[f.path] ?? ''}
                        onChange={(e) =>
                          activeMapping &&
                          setMapping({
                            ...activeMapping,
                            fields: { ...activeMapping.fields, [f.path]: e.target.value },
                          })
                        }
                      >
                        <option value="">（不导入）</option>
                        {(table?.header ?? []).map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
              </div>
            </div>
          </div>

          {parsed ? (
            <div className="card pad" style={{ marginTop: 16 }}>
              <div className="card-h">
                <h3>预览</h3>
                <span className="sub">PREVIEW</span>
                <div className="right">
                  <span className="badge b-green">将导入 {parsed.stats.imported}</span>
                  <span className="badge b-gray">跳过 {parsed.stats.skipped}</span>
                </div>
              </div>

              {parsed.warnings.length > 0 ? (
                <div style={{ maxHeight: 140, overflowY: 'auto', marginBottom: 12 }}>
                  {parsed.warnings.slice(0, 12).map((w, i) => (
                    <div key={i} style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
                      {w.row ? `第 ${w.row} 行：` : ''}
                      {w.reason}
                    </div>
                  ))}
                </div>
              ) : null}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
                  基线敏感度 {genericCsvImporter.baseLevel} · {genericCsvImporter.note}
                </span>
                <button
                  className="btn btn-primary"
                  style={{ marginLeft: 'auto' }}
                  disabled={busy || parsed.stats.imported === 0}
                  onClick={() =>
                    void submit(
                      parsed,
                      genericCsvImporter.id,
                      genericCsvImporter.name,
                      genericCsvImporter.baseLevel as 'S1',
                      'paste.csv',
                      fileFingerprint(csvText),
                    )
                  }
                >
                  {busy ? '导入中…' : '确认导入'}
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : tab === 'backup' ? (
        <>
          <div className="card pad">
            <div className="card-h">
              <h3>导出包</h3>
              <span className="sub">BACKUP</span>
              <div className="right">
                <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                  选择文件
                  <input
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void pickBackup(f);
                    }}
                  />
                </label>
              </div>
            </div>

            <p style={{ fontSize: 12, color: 'var(--txt-3)', lineHeight: 1.7, marginBottom: 10 }}>
              「设置 › 数据 › 导出」导出的那个 JSON。浏览器里的数据按来源域名隔离 ——
              换设备、或者换域名（比如把应用部署到自己的服务器）之后，就是一个空库了，
              靠它把数据搬过去。
            </p>

            <textarea
              className="input"
              rows={6}
              style={{
                width: '100%',
                resize: 'vertical',
                fontFamily: 'var(--mono)',
                fontSize: 11,
              }}
              placeholder="把导出的 JSON 粘在这里"
              value={backupText}
              onChange={(e) => setBackupText(e.target.value)}
            />
          </div>

          {backup ? (
            <div className="card pad" style={{ marginTop: 16 }}>
              <div className="card-h">
                <h3>预览</h3>
                <span className="sub">PREVIEW</span>
                <div className="right">
                  <span className="badge b-green">将导入 {backup.stats.imported}</span>
                  <span className="badge b-gray">跳过 {backup.stats.skipped}</span>
                </div>
              </div>

              <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginBottom: 12 }}>
                记录 {backup.records.length} 条 · 实体 {backup.entities.length} 个 · 关系{' '}
                {backup.links.length} 条
              </div>

              {backup.warnings.length > 0 ? (
                <div style={{ maxHeight: 140, overflowY: 'auto', marginBottom: 12 }}>
                  {backup.warnings.slice(0, 12).map((w, i) => (
                    <div key={i} style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
                      {w.sourceRef ? `${w.sourceRef.slice(0, 8)}：` : ''}
                      {w.reason}
                    </div>
                  ))}
                </div>
              ) : null}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 11.5, color: 'var(--txt-3)' }}>
                  {yishiyiJsonImporter.note}
                </span>
                <button
                  className="btn btn-primary"
                  style={{ marginLeft: 'auto' }}
                  disabled={busy || backup.stats.imported === 0}
                  onClick={() =>
                    void submit(
                      backup,
                      yishiyiJsonImporter.id,
                      yishiyiJsonImporter.name,
                      yishiyiJsonImporter.baseLevel as 'S1',
                      'backup.json',
                      fileFingerprint(backupText),
                    )
                  }
                >
                  {busy ? '导入中…' : '确认导入'}
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="card pad">
            <div className="card-h">
              <h3>GitHub</h3>
              <span className="sub">PERSONAL ACCESS TOKEN</span>
            </div>
            <div className="row-2">
              <div>
                <div className="field-l">Token</div>
                <input
                  className="input"
                  type="password"
                  placeholder="ghp_…"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </div>
              <div>
                <div className="field-l">最多拉多少个仓库</div>
                <input
                  className="input"
                  inputMode="numeric"
                  value={maxRepos}
                  onChange={(e) => setMaxRepos(e.target.value)}
                />
              </div>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 10, lineHeight: 1.7 }}>
              只读权限就够（repo 的 public_repo 或 read:user）。仓库会变成「作品」记录，
              语言构成会变成「技能」并和仓库建立证据关系。基线敏感度 {githubImporter.baseLevel}。
            </div>
            <div style={{ marginTop: 12 }}>
              <button className="btn btn-primary" onClick={runGitHub} disabled={busy}>
                {busy ? '拉取中…' : '拉取预览'}
              </button>
            </div>
          </div>

          {gh ? (
            <div className="card pad" style={{ marginTop: 16 }}>
              <div className="card-h">
                <h3>预览</h3>
                <span className="sub">PREVIEW</span>
                <div className="right">
                  <span className="badge b-green">仓库 {gh.stats.imported}</span>
                  <span className="badge b-blue">技能 {gh.entities.filter((e) => e.type === 'skill').length}</span>
                  <span className="badge b-gray">关系 {gh.links.length}</span>
                </div>
              </div>

              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                {gh.records.slice(0, 30).map((r) => (
                  <div className="tl-row" key={r.sourceRef ?? r.title ?? ''} style={{ gridTemplateColumns: '90px 1fr 70px' }}>
                    <span className="date">{String(r.occurredAt).slice(0, 10)}</span>
                    <span className="name">{r.title}</span>
                    <span className="desc" style={{ textAlign: 'right' }}>
                      {String((r.fields as { visible?: boolean }).visible ? '公开' : '私有')}
                    </span>
                  </div>
                ))}
              </div>

              {gh.warnings.length > 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 8 }}>
                  {gh.warnings.slice(0, 5).map((w, i) => (
                    <div key={i}>{w.reason}</div>
                  ))}
                </div>
              ) : null}

              <div style={{ display: 'flex', marginTop: 12 }}>
                <button
                  className="btn btn-primary"
                  style={{ marginLeft: 'auto' }}
                  disabled={busy}
                  onClick={() =>
                    void submit(
                      gh,
                      githubImporter.id,
                      githubImporter.name,
                      githubImporter.baseLevel as 'S3',
                    )
                  }
                >
                  {busy ? '导入中…' : '确认导入'}
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}

      <div className="card pad" style={{ marginTop: 16, fontSize: 12, color: 'var(--txt-3)', lineHeight: 1.8 }}>
        <b style={{ color: 'var(--txt-2)' }}>
          <Icon name="check" size={12} /> 关于撤销
        </b>
        <br />
        每次导入会生成一个批次。导入完成后，记录会带上「来源批次」，
        以后可以在数据页按批次整体撤销（接口已经有了，界面待接）。
      </div>
    </>
  );
}