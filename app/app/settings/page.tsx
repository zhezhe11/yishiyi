'use client';

import { useMemo, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { usePrefs } from '@/lib/local/prefs';
import { useAsyncData } from '@/lib/local/use-async';
import { buildExport, downloadText, toMarkdown } from '@/lib/local/export';
import {
  deleteProvider,
  listProviders,
  listTerms,
  addTerm,
  removeTerm,
  saveProvider,
  setDefaultProvider,
  type ProviderRow,
  type RedactTermRow,
} from '@/lib/db/providers';
import { encryptSecret, decryptSecret, maskKey } from '@/lib/keys/crypto';
import { discoverProvider } from '@/lib/setup';
import { fetchModels, suggestTiers } from '@/lib/providers/models';
import { TERMS } from '@/lib/terms';
import {
  DEGRADE_LABEL,
  MODE_LABEL,
  PROTOCOL_LABEL,
} from '@/lib/local/presentation';
import { useTabParam } from '@/lib/local/use-tab';
import { useAi } from '@/components/compare/CompareContext';
import ImportView from '@/components/views/ImportView';
import InboxView from '@/components/views/InboxView';
import type { CapabilityKey, Protocol, TrustTier } from '@/lib/providers/types';

type Tab = 'providers' | 'privacy' | 'terms' | 'data' | 'import' | 'inbox';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'providers', label: 'AI 连接' },
  { key: 'privacy', label: '隐私' },
  { key: 'terms', label: '敏感词典' },
  { key: 'data', label: '数据' },
  { key: 'import', label: '导入' },
  { key: 'inbox', label: '待确认' },
];

export default function SettingsPage() {
  const { status, db, userId, records, clearAll } = useStore();
  const toast = useToast();
  const [tabRaw, setTab] = useTabParam('providers');
  const tab = tabRaw as Tab;
  const [editing, setEditing] = useState<ProviderRow | 'new' | null>(null);

  const { data, reload } = useAsyncData(
    `settings:${db ? 'ready' : 'loading'}:${userId ?? ''}`,
    async () => {
      if (!db || !userId) return { providers: [], terms: [] };
      const [providers, terms] = await Promise.all([
        listProviders(db, userId),
        listTerms(db, userId),
      ]);
      return { providers, terms };
    },
  );

  const providers = data?.providers ?? [];
  const terms = data?.terms ?? [];

  const ai = useAi();
  /** 数据列表与 AI 上下文一起刷新 —— 否则保存完接入点，AI 视图还以为没配 */
  const refreshAll = async () => {
    await reload();
    await ai.reload();
  };

  if (status !== 'ready' || !db || !userId) {
    return (
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p>正在打开数据库…</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p>接入点、隐私、词典与数据</p>
        </div>
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={tab === t.key ? 'on' : ''}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'providers' ? (
        <ProvidersTab
          providers={providers}
          onEdit={setEditing}
          onChanged={refreshAll}
          db={db}
          userId={userId}
          toast={toast.show}
        />
      ) : null}

      {tab === 'privacy' ? <PrivacyTab db={db} userId={userId} /> : null}

      {tab === 'terms' ? (
        <TermsTab
          terms={terms}
          db={db}
          userId={userId}
          onChanged={refreshAll}
          toast={toast.show}
        />
      ) : null}

      {tab === 'data' ? (
        <DataTab
          db={db}
          userId={userId}
          recordCount={records.length}
          onClear={clearAll}
          toast={toast.show}
        />
      ) : null}

      {tab === 'import' ? <ImportView /> : null}
      {tab === 'inbox' ? <InboxView /> : null}

      {editing ? (
        <ProviderEditor
          db={db}
          userId={userId}
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refreshAll();
          }}
          toast={toast.show}
        />
      ) : null}
    </>
  );
}

/* ════════════════════════════════ 接入点 ════════════════════════════════ */

function ProvidersTab({
  providers,
  onEdit,
  onChanged,
  db,
  userId,
  toast,
}: {
  providers: ProviderRow[];
  onEdit: (p: ProviderRow | 'new') => void;
  onChanged: () => Promise<void>;
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
  toast: (s: string) => void;
}) {
  const [probing, setProbing] = useState<string | null>(null);
  // 不用 window.confirm —— 嵌入式浏览器里它会被直接拦掉，点了没反应
  const [confirming, setConfirming] = useState<string | null>(null);

  async function test(row: ProviderRow) {
    setProbing(row.id);
    try {
      const key = row.api_key_enc ? await decryptSecret(row.api_key_enc) : null;
      if (!key) {
        toast('解不开这个 Key —— 可能是在别的设备上填的');
        return;
      }
      const result = await discoverProvider({
        apiKey: key,
        customBaseUrl: row.base_url,
        protocol: row.protocol,
        extraHeaders: row.headers ?? {},
        timeoutMs: row.timeout_ms,
      });
      if (result.ok) {
        const caps = Object.entries(result.capabilities)
          .filter(([, v]) => v)
          .map(([k]) => TERMS.capability[k as CapabilityKey] ?? k)
          .join(' · ');
        toast(`连接成功：${caps}`);
      } else {
        const f = result.primaryFailure;
        toast(`连接失败：${f?.title ?? '未知原因'}`);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '测试失败');
    } finally {
      setProbing(null);
    }
  }

  return (
    <>
      <div className="section-title">
        接入点 <span className="link">自带 Key · 支持中转站</span>
      </div>

      {providers.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          还没有接入点。填一个 API Key 就能用自然语言记录和 AI 助手。
        </div>
      ) : (
        <div className="cols-2">
          {providers.map((p) => (
            <div className="card pad" key={p.id}>
              <div className="card-h">
                <h3>{p.name}</h3>
                {p.is_default ? <span className="badge b-green">默认</span> : null}
                <span className="badge b-gray">{PROTOCOL_LABEL[p.protocol] ?? p.protocol}</span>
                <div className="right">
                  <span
                    className={`badge ${p.tier === 'trusted' ? 'b-green' : 'b-amber'}`}
                  >
                    {TERMS.trust[p.tier]}
                  </span>
                </div>
              </div>

              <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--txt-3)', marginTop: 2 }}>
                {p.base_url}
              </div>

              <div className="pr-card" style={{ marginTop: 12 }}>
                <div className="kv">解析<b>{p.models?.parse ?? '—'}</b></div>
                <div className="kv">分析<b>{p.models?.analyze ?? '—'}</b></div>
                <div className="kv">深度<b>{p.models?.deep ?? '—'}</b></div>
              </div>

              <div className="pr-card" style={{ marginTop: 8 }}>
                <div className="kv">Key<b>{maskKey(p.api_key_enc ? '••••••••' : null)}</b></div>
                <div className="kv">通道<b>{TERMS.channel[p.channel]}</b></div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => void test(p)}
                  disabled={probing === p.id}
                >
                  {probing === p.id ? '测试中…' : '测试连接'}
                </button>
                <button className="btn btn-sm" onClick={() => onEdit(p)}>
                  编辑
                </button>
                {!p.is_default ? (
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      await setDefaultProvider(db, userId, p.id);
                      await onChanged();
                      toast('已设为默认');
                    }}
                  >
                    设为默认
                  </button>
                ) : null}
                {confirming === p.id ? (
                  <button
                    className="btn btn-sm"
                    style={{ marginLeft: 'auto', color: 'var(--red)' }}
                    onClick={async () => {
                      await deleteProvider(db, userId, p.id);
                      setConfirming(null);
                      await onChanged();
                      toast('已删除');
                    }}
                  >
                    确认删除
                  </button>
                ) : (
                  <button
                    className="btn btn-sm"
                    style={{ marginLeft: 'auto', color: 'var(--red)' }}
                    onClick={() => setConfirming(p.id)}
                  >
                    删除
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <button className="btn btn-primary" onClick={() => onEdit('new')}>
          <Icon name="plus" strokeWidth={2} />
          添加接入点
        </button>
      </div>

      <div className="card pad" style={{ marginTop: 16, fontSize: 12, color: 'var(--txt-3)', lineHeight: 1.8 }}>
        <b style={{ color: 'var(--txt-2)' }}>关于直连的说明</b>
        <br />
        浏览器直接请求大多数第三方中转站会被跨域拦截（CORS）。如果测试连接失败，浏览器只会给一个笼统的报错，
        分不清是跨域、地址写错还是对方没在跑 —— 先用浏览器打开 Base URL 确认地址本身是通的。
        协议只有 Anthropic 兼容与 OpenAI 兼容两种。
      </div>
    </>
  );
}

/* ════════════════════════════════ 编辑器 ════════════════════════════════ */

function ProviderEditor({
  db,
  userId,
  initial,
  onClose,
  onSaved,
  toast,
}: {
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
  initial: ProviderRow | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  toast: (s: string) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '我的接入点');
  const [protocol, setProtocol] = useState<Protocol>(initial?.protocol ?? 'anthropic');
  const [baseUrl, setBaseUrl] = useState(
    initial?.base_url ?? 'https://api.anthropic.com',
  );
  const [apiKey, setApiKey] = useState('');
  const [parse, setParse] = useState(initial?.models?.parse ?? 'claude-haiku-4-5');
  const [analyze, setAnalyze] = useState(initial?.models?.analyze ?? 'claude-sonnet-5-5');
  const [deep, setDeep] = useState(initial?.models?.deep ?? 'claude-opus-5-5');
  const [tier, setTier] = useState<TrustTier>(initial?.tier ?? 'semi');
  const [busy, setBusy] = useState(false);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const channel: 'direct' | 'proxy' = tier === 'trusted' ? 'direct' : 'proxy';

  /** 用一个临时 key 去上游拉模型列表；编辑时留空则用已存的密文解出来 */
  async function loadModels() {
    setFetchingModels(true);
    setModelError(null);
    try {
      const key = apiKey.trim()
        ? apiKey.trim()
        : initial?.api_key_enc
          ? await decryptSecret(initial.api_key_enc)
          : null;
      if (!key) {
        setModelError('先填 API Key');
        return;
      }
      const res = await fetchModels({
        baseUrl: baseUrl.trim() || (protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com'),
        apiKey: key,
        protocol,
      });
      if (!res.ok) {
        setModelError(explainModelError(res.error?.code, res.error?.message));
        return;
      }
      setModelOptions(res.models);
      if (res.models.length === 0) {
        setModelError('上游返回了空列表 —— 手动填模型名即可');
      }
    } finally {
      setFetchingModels(false);
    }
  }

  function autoTier() {
    const s = suggestTiers(modelOptions);
    if (s.parse) setParse(s.parse);
    if (s.analyze) setAnalyze(s.analyze);
    if (s.deep) setDeep(s.deep);
  }

  async function save() {
    setBusy(true);
    try {
      const apiKeyEnc = apiKey ? await encryptSecret(apiKey) : undefined;
      await saveProvider(db, userId, {
        id: initial?.id,
        name: name.trim() || '未命名接入点',
        protocol,
        baseUrl: baseUrl.trim(),
        apiKeyEnc: apiKeyEnc ?? null,
        models: { parse, analyze, deep },
        tier,
        channel,
        isDefault: initial?.is_default ?? false,
      });
      toast('已保存');
      await onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? '编辑接入点' : '添加接入点'}
      sub="PROVIDER"
      width={560}
      footer={
        <>
          <div className="right">
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" onClick={save} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </>
      }
    >
      <div className="row-2">
        <div>
          <div className="field-l">名称</div>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <div className="field-l">协议</div>
          <select
            className="input"
            value={protocol}
            onChange={(e) => {
              const p = e.target.value as Protocol;
              setProtocol(p);
              setBaseUrl(
                p === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com',
              );
            }}
          >
            <option value="anthropic">Anthropic 兼容</option>
            <option value="openai">OpenAI 兼容</option>
          </select>
        </div>
      </div>

      <div>
        <div className="field-l">Base URL</div>
        <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
          留空即用官方地址。中转站填它给你的地址，程序会自动补 /v1。
        </div>
      </div>

      <div>
        <div className="field-l">
          API Key{' '}
          {initial?.api_key_enc ? (
            <span style={{ color: 'var(--txt-3)', fontWeight: 400 }}>（留空则不修改）</span>
          ) : null}
        </div>
        <input
          className="input"
          type="password"
          value={apiKey}
          placeholder="sk-…"
          onChange={(e) => setApiKey(e.target.value)}
        />
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 6,
        }}
      >
        <div className="field-l" style={{ margin: 0 }}>
          模型
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={loadModels}
          disabled={fetchingModels}
          style={{ marginLeft: 'auto' }}
        >
          {fetchingModels ? '获取中…' : '从上游获取'}
        </button>
        {modelOptions.length > 0 ? (
          <button type="button" className="btn btn-sm" onClick={autoTier}>
            自动分档
          </button>
        ) : null}
      </div>

      {modelOptions.length > 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginBottom: 8 }}>
          已获取 {modelOptions.length} 个模型 —— 输入框里点一下可以选，也可以照旧手填。
        </div>
      ) : null}

      {modelError ? (
        <div style={{ fontSize: 11.5, color: 'var(--red)', marginBottom: 8 }}>
          {modelError}
        </div>
      ) : null}

      <datalist id="provider-models">
        {modelOptions.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      <div className="row-2">
        <div>
          <div className="field-l">解析模型</div>
          <input
            className="input"
            list="provider-models"
            value={parse}
            onChange={(e) => setParse(e.target.value)}
          />
        </div>
        <div>
          <div className="field-l">分析模型</div>
          <input
            className="input"
            list="provider-models"
            value={analyze}
            onChange={(e) => setAnalyze(e.target.value)}
          />
        </div>
      </div>
      <div>
        <div className="field-l">深度模型</div>
        <input
          className="input"
          list="provider-models"
          value={deep}
          onChange={(e) => setDeep(e.target.value)}
        />
        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
          模型名原样发出，程序不校验 —— 中转站的别名、自定义名字都能用。
        </div>
      </div>

      <div>
        <div className="field-l">服务商信任度</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(['trusted', 'semi', 'untrusted'] as const).map((t) => (
            <label
              key={t}
              className="card pad"
              style={{
                padding: '10px 12px',
                cursor: 'pointer',
                borderColor: tier === t ? 'var(--blue)' : 'var(--line)',
                background: tier === t ? 'rgba(31,111,92,.05)' : 'var(--panel-2)',
              }}
            >
              <input
                type="radio"
                checked={tier === t}
                onChange={() => setTier(t)}
                style={{ marginRight: 8 }}
              />
              <b style={{ fontSize: 12.5 }}>{TERMS.trust[t]}</b>
              <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 3, marginLeft: 22 }}>
                {t === 'trusted'
                  ? '可以发脱敏后的文本 —— 自然语言记录能用'
                  : t === 'semi'
                    ? '只发数值，不发原文 —— 自然语言记录不可用'
                    : '只发数值，文本整体遮蔽'}
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="pr-card">
        <div className="kv">调用通道<b>{TERMS.channel[channel]}</b></div>
        <div className="kv">外发上限<b>{tier === 'trusted' ? 'masked' : 'numbers'}</b></div>
      </div>
    </Modal>
  );
}

/* ════════════════════════════════ 隐私 ════════════════════════════════ */

function PrivacyTab({
  db,
  userId,
}: {
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
}) {
  const [prefs, setPrefs] = usePrefs();
  const { data: summary } = useAsyncData(`audit:${userId}`, async () => {
    const { auditSummary } = await import('@/lib/db/audit');
    const s = await auditSummary(db, { userId, days: 30 });
    return { calls: s.calls, byProvider: s.byProvider };
  });

  const { data: recent } = useAsyncData(`audit-rows:${userId}`, async () => {
    const { listAudit } = await import('@/lib/db/audit');
    return listAudit(db, { userId, limit: 20 });
  });

  return (
    <>
      <div className="section-title">隐私</div>
      <div className="card pad">
        <Toggle
          label="含他人姓名的记录一律不外发"
          desc="记录里出现人名时，整条标为不外发"
          on={prefs.thirdPartyNamePolicy === 'none'}
          onChange={(v) =>
            setPrefs({ thirdPartyNamePolicy: v ? 'none' : 'keep' })
          }
        />
        <Toggle
          label="心理状态记录一律聚合"
          desc="情绪、压力、精力不按单条外发，只发统计量"
          on={prefs.aggregatePsychState}
          onChange={(v) => setPrefs({ aggregatePsychState: v })}
        />
        <Toggle
          label="记录外发审计"
          desc="每次调用留下一条不含原文的记录"
          on={prefs.recordAudit}
          onChange={(v) => setPrefs({ recordAudit: v })}
        />
        <Toggle
          label="发送前预览"
          desc="调用前先给你看将要发出的内容（还没接进流程）"
          on={prefs.sendPreview}
          onChange={(v) => setPrefs({ sendPreview: v })}
        />
      </div>

      <div className="section-title">数据流向 · 近 30 天</div>
      <div className="card pad">
        {!summary || summary.calls === 0 ? (
          <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>
            还没有任何外发记录。
          </p>
        ) : (
          <>
            <div style={{ fontSize: 13, marginBottom: 10 }}>
              共 {summary.calls} 次调用
            </div>
            {summary.byProvider.map((p) => (
              // 同一个接入点会因信任等级不同分几行，只用名字做 key 会撞
              <div
                className="tl-row"
                key={`${p.provider}-${p.tier}`}
                style={{ gridTemplateColumns: '1fr 90px 60px' }}
              >
                <span className="name">{p.provider}</span>
                <span className="desc">{TERMS.trust[p.tier as TrustTier] ?? p.tier}</span>
                <span className="date" style={{ textAlign: 'right' }}>
                  {p.calls} 次
                </span>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="section-title">最近的调用</div>
      <div className="card" style={{ padding: '4px 16px' }}>
        {!recent || recent.length === 0 ? (
          <p style={{ color: 'var(--txt-3)', fontSize: 13, padding: '12px 0' }}>
            没有调用记录。审计表里不含任何原文。
          </p>
        ) : (
          recent.map((row) => (
            <div
              className="tl-row"
              key={row.id}
              style={{ gridTemplateColumns: '110px 1fr 80px 90px 70px' }}
            >
              <span className="date">{String(row.at).slice(5, 16).replace('T', ' ')}</span>
              <span className="name">{row.provider_name}</span>
              <span className="desc">{MODE_LABEL[row.mode] ?? row.mode}</span>
              <span className="desc">
                {row.record_count} 条 ·{' '}
                {(row.input_tokens ?? 0) + (row.output_tokens ?? 0)} tok
              </span>
              <span className="date" style={{ textAlign: 'right' }}>
                {row.error_code ??
                  (row.degrade_level
                    ? DEGRADE_LABEL[row.degrade_level] ?? row.degrade_level
                    : '—')}
              </span>
            </div>
          ))
        )}
      </div>
    </>
  );
}

function Toggle({
  label,
  desc,
  on,
  onChange,
  locked,
}: {
  label: string;
  desc: string;
  on: boolean;
  onChange: (v: boolean) => void;
  locked?: boolean;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '11px 0',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13 }}>{label}</div>
        <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 2 }}>{desc}</div>
      </div>
      <button
        className={`chip${on ? ' on' : ''}`}
        style={{ minWidth: 52, justifyContent: 'center' }}
        onClick={() => !locked && onChange(!on)}
        disabled={locked}
        aria-pressed={on}
      >
        {on ? '开' : '关'}
      </button>
    </div>
  );
}

/* ════════════════════════════════ 词典 ════════════════════════════════ */

function TermsTab({
  terms,
  db,
  userId,
  onChanged,
  toast,
}: {
  terms: RedactTermRow[];
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
  onChanged: () => Promise<void>;
  toast: (s: string) => void;
}) {
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState<RedactTermRow['category']>('person');

  async function add() {
    const t = term.trim();
    if (!t) return;
    await addTerm(db, userId, { term: t, category });
    setTerm('');
    await onChanged();
    toast('已加入词典');
  }

  return (
    <>
      <div className="section-title">
        敏感词典 <span className="link">这些词在脱敏时一定会被替换</span>
      </div>

      <div className="card pad">
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="比如：我的真名 / 公司名 / 孩子的学校"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <select
            className="input"
            style={{ width: 110 }}
            value={category}
            onChange={(e) => setCategory(e.target.value as RedactTermRow['category'])}
          >
            <option value="person">人名</option>
            <option value="org">机构</option>
            <option value="loc">地点</option>
            <option value="secret">敏感术语</option>
            <option value="custom">自定义</option>
          </select>
          <button className="btn btn-primary" onClick={add}>
            添加
          </button>
        </div>

        <div style={{ marginTop: 14 }}>
          {terms.length === 0 ? (
            <p style={{ color: 'var(--txt-3)', fontSize: 13 }}>
              还没有自定义词。正则抓不到「老王」这种称呼，但你自己知道它指的是谁。
            </p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {terms.map((t) => (
                <span className="chip" key={t.id} style={{ display: 'inline-flex', gap: 6 }}>
                  {t.term}
                  <i style={{ color: 'var(--txt-3)', fontSize: 10 }}>
                    {categoryLabel(t.category)}
                  </i>
                  <button
                    onClick={async () => {
                      await removeTerm(db, userId, t.term);
                      await onChanged();
                    }}
                    style={{ color: 'var(--txt-3)' }}
                    aria-label={`删除 ${t.term}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function categoryLabel(c: RedactTermRow['category']): string {
  return { person: '人名', org: '机构', loc: '地点', secret: '敏感', custom: '自定义' }[c];
}

/** 拉模型失败时给一句能照着做的提示 */
function explainModelError(code?: string, message?: string): string {
  switch (code) {
    case 'cors':
      // 浏览器里 DNS 打不通和跨域被拦都是 TypeError，分不开 —— 两种可能都提
      return '拉不到模型列表：可能是 Base URL 填错了，也可能是该服务商不允许浏览器直连（CORS）。手填模型名不受影响。';
    case 'auth':
      return '鉴权失败 —— Key 不对或已过期。';
    case 'not_found':
      return '该地址没有 /v1/models 接口 —— 手填模型名即可，不影响使用。';
    case 'network':
      return '连不上这个地址 —— 检查网络或 Base URL。';
    case 'timeout':
      return '请求超时 —— 服务商响应太慢。';
    default:
      return message ? `获取失败：${message}` : '获取失败，可以手填模型名。';
  }
}

/* ════════════════════════════════ 数据 ════════════════════════════════ */

function DataTab({
  db,
  userId,
  recordCount,
  onClear,
  toast,
}: {
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
  recordCount: number;
  onClear: () => Promise<void>;
  toast: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  // 同上：window.confirm 在嵌入式浏览器里不弹，会变成"点了没反应"
  const [confirmClear, setConfirmClear] = useState(false);

  async function exportJson() {
    setBusy(true);
    try {
      const bundle = await buildExport(db, userId);
      downloadText(
        `yishiyi-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(bundle, null, 2),
        'application/json',
      );
      toast(`已导出 ${bundle.counts.records} 条记录`);
    } finally {
      setBusy(false);
    }
  }

  async function exportMd() {
    setBusy(true);
    try {
      const bundle = await buildExport(db, userId);
      downloadText(
        `yishiyi-${new Date().toISOString().slice(0, 10)}.md`,
        toMarkdown(bundle),
        'text/markdown',
      );
      toast('已导出可读版');
    } finally {
      setBusy(false);
    }
  }

  const size = useMemo(() => `${recordCount} 条记录`, [recordCount]);

  return (
    <>
      <div className="section-title">数据</div>

      <div className="card pad">
        <div className="card-h">
          <h3>导出</h3>
          <span className="sub">BACKUP</span>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--txt-3)', lineHeight: 1.7 }}>
          导出是你唯一的手工备份。浏览器清一次缓存、或者 iOS 清理长期不用的 PWA，数据就没了。
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="btn btn-primary" onClick={exportJson} disabled={busy}>
            <Icon name="download" strokeWidth={1.8} />
            导出 JSON（完整）
          </button>
          <button className="btn" onClick={exportMd} disabled={busy}>
            导出 Markdown（可读）
          </button>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 10 }}>
          当前 {size}。API Key 在 JSON 里是密文，换设备解不开。
        </div>
      </div>

      <div className="card pad" style={{ marginTop: 16 }}>
        <div className="card-h">
          <h3>危险操作</h3>
          <span className="sub">IRREVERSIBLE</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8 }}>
          <div style={{ flex: 1, fontSize: 12.5, color: 'var(--txt-3)' }}>
            清空所有记录（含示例数据）。接入点、词典、审计不受影响。
          </div>
          <button
            className="btn"
            style={{ color: 'var(--red)', borderColor: 'rgba(180,72,60,.35)' }}
            onClick={async () => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              await onClear();
              toast('已清空');
            }}
          >
            {confirmClear ? '确认清空？导出过备份了吗' : '清空记录'}
          </button>
        </div>
      </div>
    </>
  );
}