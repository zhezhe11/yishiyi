'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Select } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { isRemote } from '@/lib/data/remote';
import { probeRemoteProvider, fetchRemoteModels } from '@/lib/providers/remote';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePrefs } from '@/lib/local/prefs';
import { useAsyncData } from '@/lib/local/use-async';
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
import type { AuthStyle, CapabilityKey, Protocol, TrustTier } from '@/lib/providers/types';
import { formatHeaderLines, parseHeaderLines } from '@/lib/providers/http';
import { getSearchConfig, saveSearchConfig, clearSearchConfig } from '@/lib/db/search-config';
import { SEARCH_PROVIDERS, searchOne, type SearchProvider } from '@/lib/search/client';
import { searchViaServer } from '@/lib/search/remote';

type Tab = 'providers' | 'search' | 'privacy' | 'account' | 'terms';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'providers', label: 'AI 连接' },
  { key: 'search', label: '联网搜索' },
  { key: 'privacy', label: '隐私' },
  { key: 'account', label: '账号' },
  { key: 'terms', label: '敏感词典' },
];

export default function SettingsPage() {
  const { status, db, userId } = useStore();
  const toast = useToast();
  const [tabRaw, setTab] = useTabParam('providers');
  // 旧链接可能是已经去掉的标签（?tab=data / import / inbox），回退到第一个
  const tab: Tab = TABS.some((t) => t.key === tabRaw) ? (tabRaw as Tab) : 'providers';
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
          
        </div>
      </div>

      <Tabs items={TABS} value={tab} onChange={setTab} />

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

      {tab === 'search' ? (
        <SearchTab db={db} userId={userId} toast={toast.show} />
      ) : null}

      {tab === 'privacy' ? <PrivacyTab db={db} userId={userId} /> : null}

      {tab === 'account' ? <AccountTab /> : null}

      {tab === 'terms' ? (
        <TermsTab
          terms={terms}
          db={db}
          userId={userId}
          onChanged={refreshAll}
          toast={toast.show}
        />
      ) : null}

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
      if (isRemote(db)) {
        const result = await probeRemoteProvider(row.id);
        if (result.ok) {
          const caps = Object.entries(result.capabilities)
            .filter(([, v]) => v)
            .map(([k]) => TERMS.capability[k as CapabilityKey] ?? k)
            .join(' · ');
          toast(`连接成功：${caps}`);
        } else {
          const first = Object.values(result.errors).find(Boolean);
          toast(`连接失败：${first ?? '未知原因'}`);
        }
        return;
      }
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
        authStyle: (row.auth_style as 'x-api-key' | 'bearer') ?? 'x-api-key',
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
                <div className="kv">Key<b>{maskKey(p.has_key || p.api_key_enc ? '••••••••' : null)}</b></div>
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
        <b style={{ color: 'var(--txt-2)' }}>关于第三方中转站</b>
        <br />
        中转站按它给的协议选：多数是「OpenAI 兼容」，少数转 Anthropic 的选「Anthropic 兼容」，
        并在鉴权方式里改成 <code>Authorization: Bearer</code> —— 它们大多不认官方的 x-api-key。
        有的站还要额外的分组头，填在「自定义请求头」里。
        <br />
        Web 版如果直连被跨域拦截，会自动尝试本项目的服务端转发；这不需要中转站开放 CORS。
        纯静态导出的桌面 / 安卓包没有服务端，仍只能直连。判断方法是在浏览器里打开 Base URL
        —— 打不开就是地址或网络问题；打得开但转发仍失败，再检查协议、鉴权方式和模型名。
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
  const [authStyle, setAuthStyle] = useState<AuthStyle>(
    (initial?.auth_style as AuthStyle) ?? 'x-api-key',
  );
  const [headerText, setHeaderText] = useState(formatHeaderLines(initial?.headers ?? {}));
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
      if (isRemote(db) && !apiKey.trim() && initial?.id) {
        // 远程模式：Key 在服务端，直接让服务端用它去拉
        const models = await fetchRemoteModels(initial.id);
        setModelOptions(models);
        if (models.length === 0) setModelError('上游返回了空列表 —— 手动填模型名即可');
        return;
      }
      const key = apiKey.trim()
        ? apiKey.trim()
        : initial?.api_key_enc && !isRemote(db)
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
        // 拉模型列表和真的发对话走同一套鉴权与请求头 —— 否则中转站能聊天却拉不到模型
        authStyle,
        extraHeaders: parseHeaderLines(headerText),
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
      const remote = isRemote(db);
      const apiKeyEnc = apiKey && !remote ? await encryptSecret(apiKey) : undefined;
      await saveProvider(db, userId, {
        id: initial?.id,
        name: name.trim() || '未命名接入点',
        protocol,
        baseUrl: baseUrl.trim(),
        apiKeyEnc: remote ? undefined : (apiKeyEnc ?? null),
        apiKey: remote && apiKey.trim() ? apiKey.trim() : undefined,
        models: { parse, analyze, deep },
        headers: parseHeaderLines(headerText),
        authStyle,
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
          <Select
            ariaLabel="协议"
            value={protocol}
            onChange={(v) => {
              const p = v as Protocol;
              setProtocol(p);
              setBaseUrl(
                p === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com',
              );
            }}
            options={[
              { value: 'anthropic', label: 'Anthropic 兼容' },
              { value: 'openai', label: 'OpenAI 兼容' },
            ]}
          />
        </div>
      </div>

      <div>
        <div className="field-l">Base URL</div>
        <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
          留空即用官方地址。中转站填它给你的地址，程序会自动补 /v1（已经带 /v1 的不重复补）。
          必须以 https:// 开头 —— 浏览器会拦下 http 的跨站请求。
        </div>
      </div>

      <div>
        <div className="field-l">
          API Key{' '}
          {(initial?.has_key || initial?.api_key_enc) ? (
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

      {protocol === 'anthropic' ? (
        <div>
          <div className="field-l">鉴权方式</div>
          <Select
            ariaLabel="鉴权方式"
            value={authStyle}
            onChange={(v) => setAuthStyle(v as AuthStyle)}
            options={[
              { value: 'x-api-key', label: 'x-api-key（Anthropic 官方）' },
              { value: 'bearer', label: 'Authorization: Bearer（多数中转站）' },
            ]}
          />
          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
            中转站报 401 先换这里试试 —— 它们大多不认 x-api-key。
          </div>
        </div>
      ) : null}

      <div>
        <div className="field-l">自定义请求头（可选）</div>
        <textarea
          className="input"
          rows={3}
          value={headerText}
          onChange={(e) => setHeaderText(e.target.value)}
          placeholder="每行一个，如 X-Title: growth-app"
          style={{ resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 12 }}
        />
        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
          每行一个「名字: 值」，值请用英文或拼音（HTTP 头不支持中文）。有些中转站靠这几个头做分组或计费，官方地址留空即可。
        </div>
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
        <div style={{ fontSize: 12, color: 'var(--txt-3)', marginBottom: 8 }}>
          已获取 {modelOptions.length} 个模型 —— 直接从下拉框选择；列表里没有的，选「手填模型名…」。
        </div>
      ) : null}

      {modelError ? (
        <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>
          {modelError}
        </div>
      ) : null}

      <div className="row-2">
        <ModelField
          label="解析模型"
          value={parse}
          options={modelOptions}
          onChange={setParse}
        />
        <ModelField
          label="分析模型"
          value={analyze}
          options={modelOptions}
          onChange={setAnalyze}
        />
      </div>
      <div>
        <ModelField
          label="深度模型"
          value={deep}
          options={modelOptions}
          onChange={setDeep}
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
              <b style={{ fontSize: 13 }}>{TERMS.trust[t]}</b>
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
          label="解析双跑投票"
          desc="同一段解析两次，结果不一致就整批标成「待确认」——更稳，但每次模型调用翻倍"
          on={prefs.parseVote}
          onChange={(v) => setPrefs({ parseVote: v })}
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
        <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 2 }}>{desc}</div>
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
          <Select
            ariaLabel="词条分类"
            style={{ width: 110 }}
            value={category}
            onChange={(v) => setCategory(v as RedactTermRow['category'])}
            options={[
              { value: 'person', label: '人名' },
              { value: 'org', label: '机构' },
              { value: 'loc', label: '地点' },
              { value: 'secret', label: '敏感术语' },
              { value: 'custom', label: '自定义' },
            ]}
          />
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
                  <i style={{ color: 'var(--txt-3)', fontSize: 11 }}>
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
/**
 * 模型选择：有上游列表时用真正的 select，避免 datalist 在部分浏览器里
 * 不展开、必须输入字符才显示候选。中转站模型不在列表里时仍可手填。
 */
function ModelField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const custom = options.length > 0 && !options.includes(value);

  return (
    <div>
      <div className="field-l">{label}</div>
      {options.length > 0 ? (
        <Select
          ariaLabel={label}
          value={custom ? '__custom__' : value}
          onChange={(v) => onChange(v === '__custom__' ? '' : v)}
          options={[
            ...options.map((model) => ({ value: model, label: model })),
            { value: '__custom__', label: '手填模型名…' },
          ]}
        />
      ) : null}
      {options.length === 0 || custom ? (
        <input
          className="input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="输入模型 ID"
          aria-label={`${label}（手填）`}
          style={options.length > 0 ? { marginTop: 6 } : undefined}
        />
      ) : null}
    </div>
  );
}

function explainModelError(code?: string, message?: string): string {
  switch (code) {
    case 'cors':
      return '地址是通的，但它不允许浏览器跨域调用。这个改不了 —— 换一个开了 CORS 的中转地址，或者直接手填模型名（不影响使用）。';
    case 'auth':
      return '鉴权失败 —— Key 不对或已过期。';
    case 'not_found':
      return '该地址没有 /v1/models 接口 —— 手填模型名即可，不影响使用。';
    case 'network':
      return '这个地址根本连不上 —— Base URL 写错了、域名解析不了，或者网络不通。';
    case 'timeout':
      return '请求超时 —— 服务商响应太慢。';
    default:
      return message ? `获取失败：${message}` : '获取失败，可以手填模型名。';
  }
}

/* ════════════════════════════════ 数据 ════════════════════════════════ */

/* ════════════════════════════════ 搜索服务 ════════════════════════════════ */

/**
 * 智能 AI 在提问时要实时查外部资料，就得有一个搜索服务。
 * 这里配一个 Key —— 和模型接入点一样，加密后只存本地。
 */
function SearchTab({
  db,
  userId,
  toast,
}: {
  db: NonNullable<ReturnType<typeof useStore>['db']>;
  userId: string;
  toast: (s: string) => void;
}) {
  const { data, reload } = useAsyncData(`search-config:${userId}`, async () =>
    getSearchConfig(db, userId),
  );

  // 草稿：没动过的字段跟着已存的配置走，避免用 effect 回填
  const [draft, setDraft] = useState<{
    provider?: SearchProvider;
    key?: string;
    maxResults?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [probe, setProbe] = useState<string | null>(null);

  const remote = isRemote(db);
  const provider = draft?.provider ?? data?.provider ?? 'tavily';
  const key = draft?.key ?? '';
  const maxResults = draft?.maxResults ?? data?.max_results ?? 5;
  const hasStoredKey = Boolean(data?.has_key ?? data?.api_key_enc);
  const meta = SEARCH_PROVIDERS.find((p) => p.id === provider);

  async function save() {
    setBusy(true);
    try {
      if (remote) {
        await saveSearchConfig(db, {
          userId,
          provider,
          apiKeyEnc: null,
          maxResults,
          apiKey: key.trim() || undefined,
          keepKey: !key.trim(),
        });
      } else {
        const apiKeyEnc = key.trim()
          ? await encryptSecret(key.trim())
          : (data?.api_key_enc ?? null);
        await saveSearchConfig(db, { userId, provider, apiKeyEnc, maxResults });
      }
      setDraft(null);
      await reload();
      toast('已保存');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setProbe('测试中…');
    try {
      if (remote) {
        const { hits, error } = await searchViaServer('人工智能 最新进展', 3);
        setProbe(
          error ??
            (hits.length > 0
              ? `通了：返回 ${hits.length} 条，第一条「${hits[0].title.slice(0, 24)}」`
              : '通了，但没有返回结果'),
        );
        return;
      }
      const k =
        key.trim() || (data?.api_key_enc ? await decryptSecret(data.api_key_enc) : null);
      if (!k) {
        setProbe('先填一个 Key');
        return;
      }
      const { hits, error } = await searchOne({
        provider,
        apiKey: k,
        query: '人工智能 最新进展',
        maxResults: 3,
      });
      setProbe(
        error ??
          (hits.length > 0
            ? `通了：返回 ${hits.length} 条，第一条「${hits[0].title.slice(0, 24)}」`
            : '通了，但没有返回结果'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    await clearSearchConfig(db, userId);
    setDraft(null);
    setProbe(null);
    await reload();
    toast('已清除');
  }

  return (
    <>
      <div className="card pad">
        <div className="card-h">
          <h3>联网搜索</h3>
          <span className="sub">WEB SEARCH</span>
          <div className="right">
            {hasStoredKey ? (
              <span className="badge b-green">已配置</span>
            ) : (
              <span className="badge b-amber">未配置</span>
            )}
          </div>
        </div>

        <p style={{ fontSize: 12.5, color: 'var(--txt-3)', lineHeight: 1.8, marginTop: 4 }}>
          「AI 精选」用它把新内容找回来 —— 模型只决定搜什么，正文链接必须来自搜索引擎的
          真实结果。没有配这一项时，精选只能给已抓到的条目排序。
        </p>

        <label style={{ fontSize: 12, color: 'var(--txt-2)', display: 'block', marginTop: 16 }}>
          服务商
        </label>
        <select
          className="input"
          style={{ marginTop: 6, width: '100%' }}
          value={provider}
          onChange={(e) =>
            setDraft((d) => ({ ...(d ?? {}), provider: e.target.value as SearchProvider }))
          }
        >
          {SEARCH_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        {meta ? (
          <p style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 6 }}>
            {meta.note} ·{' '}
            <a href={meta.signup} target="_blank" rel="noreferrer" className="link">
              去申请 Key
            </a>
          </p>
        ) : null}

        <label style={{ fontSize: 12, color: 'var(--txt-2)', display: 'block', marginTop: 14 }}>
          API Key
        </label>
        <input
          className="input"
          style={{ marginTop: 6, width: '100%' }}
          type="password"
          placeholder={hasStoredKey ? '已保存 —— 留空则保持不变' : '粘贴你的搜索服务 Key'}
          value={key}
          onChange={(e) => setDraft((d) => ({ ...(d ?? {}), key: e.target.value }))}
        />

        <label style={{ fontSize: 12, color: 'var(--txt-2)', display: 'block', marginTop: 14 }}>
          每条查询取回几条
        </label>
        <div className="input-wrap" style={{ marginTop: 6, maxWidth: 160 }}>
          <input
            className="input"
            type="number"
            min={1}
            max={10}
            value={maxResults}
            onChange={(e) =>
              setDraft((d) => ({
                ...(d ?? {}),
                maxResults: Math.min(10, Math.max(1, Number(e.target.value) || 5)),
              }))
            }
          />
          <span className="unit">条</span>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            保存
          </button>
          <button className="btn" onClick={() => void test()} disabled={busy}>
            测试搜索
          </button>
          {hasStoredKey ? (
            <button className="btn" style={{ color: 'var(--red)' }} onClick={() => void clear()}>
              清除
            </button>
          ) : null}
        </div>

        {probe ? (
          <p
            style={{
              fontSize: 12,
              marginTop: 12,
              color: /通了/.test(probe) ? 'var(--blue-deep)' : 'var(--txt-3)',
              lineHeight: 1.7,
            }}
          >
            {probe}
          </p>
        ) : null}
      </div>
    </>
  );
}

function AccountTab() {
  const { status, user, logout } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (status === 'offline') {
    return (
      <div className="card pad">
        <div className="card-h">
          <h3>本地模式</h3>
          <span className="sub">offline</span>
        </div>
        <p style={{ fontSize: 12, color: 'var(--txt-2)', lineHeight: 1.8 }}>
          这个版本没有连到账号服务，所有数据留在本机浏览器里。
          用服务端版本打开时才会出现登录。
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="card pad">
        <p style={{ fontSize: 12, color: 'var(--txt-2)' }}>还没有登录。</p>
      </div>
    );
  }

  const since = user.createdAt ? new Date(user.createdAt).toLocaleDateString('zh-CN') : '—';

  return (
    <div className="card pad">
      <div className="card-h">
        <h3>账号</h3>
        <span className="sub">{user.id.slice(0, 8)}</span>
      </div>

      <div className="row-2" style={{ gap: 14 }}>
        <div>
          <div className="field-l">邮箱</div>
          <div style={{ fontSize: 13 }}>{user.email}</div>
        </div>
        <div>
          <div className="field-l">注册于</div>
          <div style={{ fontSize: 13, fontFamily: 'var(--mono)' }}>{since}</div>
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 16, lineHeight: 1.7 }}>
        会话保存在这台设备的 cookie 里，30 天后过期。
        当前数据仍存在浏览器本地，接入服务端存储后新记录会直接写进账号。
      </p>

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        {confirming ? (
          <>
            <button
              className="btn btn-sm"
              style={{ color: 'var(--red)' }}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void logout().finally(() => {
                  setBusy(false);
                  setConfirming(false);
                });
              }}
            >
              {busy ? '退出中…' : '确认退出'}
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setConfirming(false)}>
              取消
            </button>
          </>
        ) : (
          <button className="btn btn-sm" onClick={() => setConfirming(true)}>
            退出登录
          </button>
        )}
      </div>
    </div>
  );
}
