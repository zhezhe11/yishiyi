'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { parseDate, type CalendarDate } from '@internationalized/date';

import { DatePicker } from '@/components/boardui/components/base/date-picker/date-picker';
import { Modal } from './Modal';
import { Select } from './Select';
import { useToast } from './toast';
import { useStore, type AddRecordInput } from '@/lib/local/store';
import { DOMAIN_META } from '@/lib/local/presentation';
import { policyOf } from '@/lib/sensitivity/policy';
import { DOMAIN_FIELD_SCHEMAS } from '@/lib/llm/schemas/envelope';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import { kindLabel } from '@/lib/domain/kind-labels';
import type { FieldPolicy } from '@/lib/sensitivity/types';

/**
 * 快速记录 —— 字段由域策略驱动。
 *
 * 新增域或改字段时不用动这个组件：表单自己会长出来。
 */

const DOMAINS: Domain[] = [
  'sport',
  'body',
  'state',
  'skill',
  'reading',
  'geo',
  'stage',
  'trend',
  'social',
  'goal',
  'work',
  'finance',
];

/** 这些字段由表单单独处理，不渲染成普通输入 */
const SKIP = new Set(['occurredAt', 'note', 'title']);

export function QuickAdd({
  open,
  onClose,
  initialDomain = 'sport',
}: {
  open: boolean;
  onClose: () => void;
  initialDomain?: Domain;
}) {
  const { add, db, userId, refresh } = useStore();
  const titleRef = useRef<HTMLInputElement | null>(null);

  // 打开就能直接打字。触屏上不抢焦点 —— 键盘一弹起来，上面的模块选择就被挡住了
  useEffect(() => {
    if (!open || window.matchMedia('(pointer: coarse)').matches) return;
    const t = window.setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 30);
    return () => window.clearTimeout(t);
  }, [open]);
  const toast = useToast();

  const [domain, setDomain] = useState<Domain>(initialDomain);
  const [kind, setKind] = useState<string>(DOMAIN_KINDS[initialDomain][0]);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(() => todayInput());
  const whenDate = useMemo<CalendarDate | null>(() => {
    if (!when) return null;
    try {
      return parseDate(when);
    } catch {
      return null;
    }
  }, [when]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const fields = useMemo(
    () =>
      policyOf(domain).fields.filter(
        (f) => !SKIP.has(f.path) && !f.freeTextCarrier,
      ),
    [domain],
  );

  const required = useMemo(() => {
    const req = DOMAIN_FIELD_SCHEMAS[domain]?.required ?? [];
    return new Set(req as string[]);
  }, [domain]);

  function switchDomain(next: Domain) {
    setDomain(next);
    setKind(DOMAIN_KINDS[next][0]);
    setValues({});
  }

  async function submit() {
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = values[f.path];
      if (raw === undefined || raw === '') continue;
      const v = coerce(f, raw);
      if (v !== undefined) payload[f.path] = v;
    }

    // 有些域把标题也存进 payload
    if ('title' in (DOMAIN_FIELD_SCHEMAS[domain]?.properties ?? {}) && title) {
      payload.title = title;
    }
    if (domain === 'skill' && !payload.name && title) payload.name = title;
    if (domain === 'reading' && title) payload.title = title;

    const record: AddRecordInput = {
      domain,
      kind,
      occurredAt: resolveWhen(when),
      title: title || defaultTitle(domain),
      payload,
      note: note || null,
    };

    setBusy(true);
    try {
      const id = await add(record);
      // 记错了当场就能撤，不用去「全部记录」里翻出来删
      toast.show(`已记进「${DOMAIN_META[domain].label}」`, {
        label: '撤销',
        run: () => {
          if (!db || !userId) return;
          void import('@/lib/db/records')
            .then(({ softDeleteRecord }) => softDeleteRecord(db, { userId, id }))
            .then(refresh);
        },
      });
      setTitle('');
      setNote('');
      setValues({});
      onClose();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : '记录失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="新建记录"
      onSubmit={busy ? undefined : () => void submit()}
      footer={
        <>
          <div className="right">
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" onClick={submit} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </>
      }
    >
      <div>
        <div className="field-l">记录到</div>
        <div className="chips">
          {DOMAINS.map((d) => (
            <button
              key={d}
              className={`chip${d === domain ? ' on' : ''}`}
              onClick={() => switchDomain(d)}
              type="button"
            >
              {DOMAIN_META[d].label}
            </button>
          ))}
        </div>
      </div>

      <div className="row-2">
        <div>
          <div className="field-l">具体类型</div>
          <Select
            ariaLabel="具体类型"
            value={kind}
            onChange={setKind}
            options={DOMAIN_KINDS[domain].map((k) => ({ value: k, label: kindLabel(k) }))}
          />
        </div>
        <div>
          <div className="field-l">时间</div>
          <DatePicker
            aria-label="时间"
            className="w-full"
            value={whenDate}
            onChange={(v) => setWhen(v ? v.toString() : '')}
          />
        </div>
      </div>

      <div>
        <div className="field-l">
          标题 {required.size > 0 ? <span className="req">*</span> : null}
        </div>
        <input
          className="input"
          value={title}
          ref={titleRef}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder={placeholderFor(domain)}
        />
      </div>

      <div className="row-2">
        {fields.map((f) => (
          <div key={f.path}>
            <div className="field-l">
              {labelOf(f.path)}
              {required.has(f.path) ? <span className="req">*</span> : null}
            </div>
            {f.shape === 'enum' ? (
              <Select
                ariaLabel={labelOf(f.path)}
                value={values[f.path] || '__none__'}
                onChange={(v) =>
                  setValues((prev) => ({ ...prev, [f.path]: v === '__none__' ? '' : v }))
                }
                options={[
                  { value: '__none__', label: '—' },
                  ...(f.enumValues ?? []).map((o) => ({ value: o, label: enumLabel(f.path, o) })),
                ]}
              />
            ) : f.shape === 'boolean' ? (
              <div className="seg">
                <button
                  type="button"
                  className={values[f.path] === 'true' ? 'on' : ''}
                  onClick={() => setValues((v) => ({ ...v, [f.path]: 'true' }))}
                >
                  是
                </button>
                <button
                  type="button"
                  className={values[f.path] === 'false' ? 'on' : ''}
                  onClick={() => setValues((v) => ({ ...v, [f.path]: 'false' }))}
                >
                  否
                </button>
              </div>
            ) : (
              <div className="input-wrap">
                <input
                  className="input"
                  inputMode={f.shape === 'number' || f.shape === 'money' ? 'decimal' : 'text'}
                  value={values[f.path] ?? ''}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f.path]: e.target.value }))
                  }
                  placeholder={f.shape === 'number' || f.shape === 'money' ? '0' : ''}
                />
                {f.unit ? <span className="unit">{f.unit}</span> : null}
              </div>
            )}
          </div>
        ))}
      </div>

      <div>
        <div className="field-l">备注</div>
        <textarea
          className="input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="今天发生了什么、状态如何…"
        />
      </div>
    </Modal>
  );
}

function coerce(f: FieldPolicy, raw: string): unknown {
  switch (f.shape) {
    case 'number':
    case 'money': {
      const n = Number(raw.replace(/[^\d.\-]/g, ''));
      return Number.isFinite(n) ? n : undefined;
    }
    case 'boolean':
      return raw === 'true';
    case 'array':
      return raw.split(/[,;、]/).map((s) => s.trim()).filter(Boolean);
    default:
      return raw;
  }
}

function todayInput(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 日期框空着或填错时退回"现在"，别把 Invalid Date 传进数据库 */
function resolveWhen(value: string): Date {
  if (!value) return new Date();
  const d = new Date(`${value}T12:00:00`);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function defaultTitle(domain: Domain): string {
  return DOMAIN_META[domain].label;
}

function placeholderFor(domain: Domain): string {
  const map: Partial<Record<Domain, string>> = {
    sport: '硬拉 120kg、跑了 5 公里…',
    body: '晨起体重',
    skill: 'Rust 所有权模型',
    reading: '读完《…》',
    geo: '泉州',
    trend: 'AI 应用层成为新入口',
    stage: '搬到杭州',
    social: '和老周吃饭',
  };
  return map[domain] ?? '';
}

function labelOf(path: string): string {
  const map: Record<string, string> = {
    sleepQuality: '睡眠质量',
    occurredAt: '时间',
    note: '备注',
    sets: '组次',
    track: '轨道',
    stageTitle: '阶段名称',
    role: '角色',
    org: '单位',
    startDate: '开始日期',
    endDate: '结束日期',
    isCurrent: '是否当前',
    detail: '详情',
    evidence: '证据',
    placeType: '地点类型',
    cost: '花费',
    tags: '标签',
    highlight: '推荐',
    avoid: '避雷',
    title: '标题',
    topics: '主题',
    type: '类型',
    amount: '金额',
    currency: '币种',
    account: '账户',
    goalType: '目标类型',
    target: '目标值',
    unit: '单位',
    dueDate: '截止日期',
    cadence: '频率',
    url: '链接',
    publishedAt: '发布日期',
    implication: '对我的影响',
    weightKg: '体重',
    bodyFatPct: '体脂率',
    restingHr: '静息心率',
    sport: '运动类型',
    distanceKm: '距离',
    durationMin: '时长',
    rpe: '强度 RPE',
    isPb: '是否 PR',
    mood: '情绪 1–5',
    sleepHours: '睡眠小时',
    energy: '精力 1–5',
    stress: '压力 1–5',
    name: '名称',
    category: '类别',
    level: '熟练度 1–5',
    source: '来源',
    topicPath: '主题路径',
    progress: '进度 %',
    author: '作者',
    status: '状态',
    rating: '评分',
    pages: '页数',
    place: '地点',
    country: '国家',
    purpose: '目的',
    days: '停留天数',
    personName: '对方',
    relation: '关系',
    activity: '活动',
    scope: '作用域',
    horizon: '时间跨度',
    confidence: '把握度 %',
    visible: '公开',
    workType: '类型',
  };
  return map[path] ?? path;
}

function enumLabel(path: string, value: string): string {
  const map: Record<string, Record<string, string>> = {
    sport: { run: '跑步', lift: '力量训练', swim: '游泳', cycle: '骑行', walk: '步行', other: '其他' },
    category: { hard: '技术', soft: '软技能', domain: '领域' },
    source: { learn: '学习', practice: '练习', use: '使用' },
    status: { reading: '在读', finished: '读完', abandoned: '弃读', want: '想读', tracking: '追踪中', confirmed: '已验证', dropped: '已放弃' },
    placeType: {
      city: '城市',
      country: '国家',
      region: '地区',
      district: '区县',
      venue: '场所',
    },
    purpose: { live: '居住', work: '工作', study: '读书', travel: '旅行', other: '其他' },
    activity: { meet: '见面', call: '通话', event: '活动', conflict: '冲突', milestone: '里程碑', review: '复盘' },
    scope: { society: '社会', personal: '个人' },
    horizon: { near: '近期', mid: '中期', long: '长期' },
    workType: { article: '文章', code: '代码', talk: '演讲', certificate: '证书', course: '课程', project: '项目' },
    track: { student: '学业', career: '职场' },
    type: { income: '收入', expense: '支出', invest: '投资' },
    goalType: { goal: '目标', habit: '习惯' },
    cadence: {
      daily: '每天',
      weekly: '每周',
      monthly: '每月',
      yearly: '每年',
      once: '一次',
    },
    currency: { CNY: '人民币', USD: '美元', EUR: '欧元', JPY: '日元' },
  };
  return map[path]?.[value] ?? value;
}