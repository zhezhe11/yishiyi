/**
 * 本地需求分析器 —— 把一段叙述拆成结构化记录。
 *
 * 这是 §4 那条管线的"无模型版本"：
 *   ⓪ 脱敏（写入时才做）→ ① 意图识别 → ② 域路由 → ③ 字段抽取
 *   → ④ 歧义澄清 → ⑤ 待执行动作
 *
 * 为什么不调模型：接入点还没配的时候，这条路也要能用；
 * 而且规则分析是确定性的，用户能看懂它为什么这么判断。
 * 配了模型之后，同一套界面换成 LLM 结果即可（§16 解析信封）。
 */

import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';
import { kindLabel } from '@/lib/domain/kind-labels';
import { policyOf } from '@/lib/sensitivity/policy';

export type Intent = 'record' | 'query' | 'plan' | 'meta';

export interface AnalysisField {
  path: string;
  label: string;
  value: unknown;
  confidence: number;
  /** 从文本的哪一段抽出来的 */
  source: string;
}

export interface AnalysisStep {
  key: string;
  title: string;
  detail: string;
  ok: boolean;
}

export interface Analysis {
  text: string;
  intent: Intent;
  intentConfidence: number;
  domain: Domain | null;
  domainConfidence: number;
  /** 命中的关键词，让用户看到"为什么是这个域" */
  domainHits: string[];
  fields: AnalysisField[];
  when: Date;
  whenLabel: string;
  clarifications: string[];
  steps: AnalysisStep[];
  /** 建议写入的 kind */
  kind: string | null;
  /** 这条能不能直接落库 */
  ready: boolean;
}

/* ------------------------------------------------------------------ */

const DOMAIN_KEYWORDS: Record<Domain, string[]> = {
  sport: ['跑', '跑步', '公里', 'km', '配速', '深蹲', '硬拉', '卧推', '训练', '健身', '游泳', '骑行', '走路', '步数', '组', 'kg'],
  body: ['体重', '体脂', '公斤', '心率', '瘦了', '胖了'],
  state: ['睡', '失眠', '情绪', '心情', '压力', '精力', '累', '焦虑', '开心'],
  skill: ['学习', '学了', '练了', '课程', '看书', '教程', '啃', '复习'],
  reading: ['读完', '在读', '这本书', '《', '作者', '页'],
  geo: ['去了', '搬到', '出差', '旅游', '到了', '城市', '回老家'],
  trend: ['趋势', '我觉得会', '预测', '以后会', '未来'],
  stage: ['搬家', '入职', '离职', '晋升', '毕业', '换工作', '开始独立'],
  social: ['和', '见面', '吃饭', '聊了', '朋友', '同事', '聚会'],
  goal: ['目标', '计划', '坚持', '每天', '打卡'],
  work: ['发布', '上线', '项目', '作品', '写了篇', '开源'],
  finance: ['花了', '收入', '工资', '支出', '存了', '赚了'],
};

const INTENT_HINTS = {
  query: ['多少', '几次', '呢', '吗', '？', '?', '怎么样', '统计'],
  plan: ['打算', '计划', '准备', '接下来', '目标'],
} as const;

/** 中英文数字（只处理到 99，够用） */
const CN_NUM: Record<string, number> = {
  零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/* ------------------------------------------------------------------ */

export function analyze(raw: string, now = new Date()): Analysis {
  const text = raw.trim();
  const steps: AnalysisStep[] = [];

  /* ① 意图识别 */
  const intent = detectIntent(text);
  steps.push({
    key: 'intent',
    title: '意图识别',
    detail: `${intent.label}（${Math.round(intent.confidence * 100)}%）`,
    ok: true,
  });

  /* ② 域路由 */
  const route = detectDomain(text);
  steps.push({
    key: 'domain',
    title: '领域路由',
    detail: route.domain
      ? `${route.label} · 命中 ${route.hits.join('、')}`
      : '没能判断属于哪个域',
    ok: route.domain !== null,
  });

  /* ③ 时间 */
  const when = detectWhen(text, now);
  steps.push({
    key: 'time',
    title: '时间归一',
    detail: when.label,
    ok: true,
  });

  /* ④ 字段抽取 */
  const fields = route.domain ? extractFields(route.domain, text) : [];
  steps.push({
    key: 'fields',
    title: '字段抽取',
    detail:
      fields.length === 0
        ? '没有识别出具体数值'
        : fields.map((f) => `${f.label}=${String(f.value)}`).join(' · '),
    ok: fields.length > 0,
  });

  /* ⑤ 歧义澄清 */
  const clarifications = buildClarifications(route.domain, fields, text);
  steps.push({
    key: 'clarify',
    title: '歧义澄清',
    detail:
      clarifications.length === 0
        ? '没有需要确认的地方'
        : `${clarifications.length} 处需要你确认`,
    ok: clarifications.length === 0,
  });

  const kind = route.domain ? pickKind(route.domain, text, fields) : null;
  steps.push({
    key: 'dispatch',
    title: '分工与执行',
    detail: kind ? `写入 ${route.label} › ${kindLabel(kind)}` : '无法确定落库位置',
    ok: kind !== null,
  });

  return {
    text,
    intent: intent.intent,
    intentConfidence: intent.confidence,
    domain: route.domain,
    domainConfidence: route.confidence,
    domainHits: route.hits,
    fields,
    when: when.date,
    whenLabel: when.label,
    clarifications,
    steps,
    kind,
    ready: intent.intent === 'record' && route.domain !== null && kind !== null,
  };
}

/* ------------------------------------------------------------------ */

function detectIntent(text: string): {
  intent: Intent;
  label: string;
  confidence: number;
} {
  const queryHits = INTENT_HINTS.query.filter((k) => text.includes(k));
  if (queryHits.length > 0) {
    return {
      intent: 'query',
      label: '你在问一个问题，不是要记录',
      confidence: Math.min(0.9, 0.5 + queryHits.length * 0.15),
    };
  }
  const planHits = INTENT_HINTS.plan.filter((k) => text.includes(k));
  if (planHits.length > 0) {
    return {
      intent: 'plan',
      label: '你在描述一个计划',
      confidence: Math.min(0.85, 0.5 + planHits.length * 0.15),
    };
  }
  if (text.length < 4) {
    return { intent: 'meta', label: '信息太少，判断不了', confidence: 0.3 };
  }
  return { intent: 'record', label: '这是一条记录', confidence: 0.85 };
}

function detectDomain(text: string): {
  domain: Domain | null;
  label: string;
  hits: string[];
  confidence: number;
} {
  const scores: Array<{ domain: Domain; hits: string[]; score: number }> = [];

  for (const [domain, words] of Object.entries(DOMAIN_KEYWORDS) as Array<
    [Domain, string[]]
  >) {
    const hits = words.filter((w) => text.includes(w));
    if (hits.length === 0) continue;
    // 长词权重更高：命中「读完」比命中「读」更有信息量
    const score = hits.reduce((acc, w) => acc + Math.min(3, w.length), 0);
    scores.push({ domain, hits, score });
  }

  if (scores.length === 0) {
    return { domain: null, label: '未识别', hits: [], confidence: 0 };
  }

  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];
  const total = scores.reduce((a, b) => a + b.score, 0);

  return {
    domain: best.domain,
    label: domainLabel(best.domain),
    hits: best.hits.slice(0, 4),
    confidence: Math.min(0.95, best.score / Math.max(1, total)),
  };
}

function detectWhen(text: string, now: Date): { date: Date; label: string } {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);

  if (text.includes('前天')) {
    d.setDate(d.getDate() - 2);
    return { date: d, label: '前天' };
  }
  if (text.includes('昨天')) {
    d.setDate(d.getDate() - 1);
    return { date: d, label: '昨天' };
  }
  if (text.includes('上周')) {
    d.setDate(d.getDate() - 7);
    return { date: d, label: '上周（按 7 天前）' };
  }
  if (text.includes('今天') || text.includes('刚刚')) {
    return { date: d, label: '今天' };
  }

  const explicit = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text);
  if (explicit) {
    const dt = new Date(
      Number(explicit[1]),
      Number(explicit[2]) - 1,
      Number(explicit[3]),
      12,
    );
    if (!Number.isNaN(dt.getTime())) {
      return {
        date: dt,
        label: `${explicit[1]}-${explicit[2]}-${explicit[3]}`,
      };
    }
  }

  return { date: d, label: '未提到时间，按今天算' };
}

function extractFields(domain: Domain, text: string): AnalysisField[] {
  const out: AnalysisField[] = [];
  const push = (
    path: string,
    label: string,
    value: unknown,
    source: string,
    confidence = 0.9,
  ) => out.push({ path, label, value, source, confidence });

  // 距离
  const distance = /(\d+(?:\.\d+)?)\s*(公里|km|千米)/i.exec(text);
  if (distance && (domain === 'sport' || domain === 'geo')) {
    push('distanceKm', '距离', Number(distance[1]), distance[0]);
  }

  // 时长
  const min = /(\d+)\s*(分钟|min)/i.exec(text);
  const hour = /(\d+(?:\.\d+)?)\s*(小时|h\b)/i.exec(text);
  if (min) {
    push('durationMin', '时长', Number(min[1]), min[0]);
  } else if (hour) {
    push('durationMin', '时长', Math.round(Number(hour[1]) * 60), hour[0]);
  }

  // 组数
  const sets = /(\d+)\s*(组|sets?)/i.exec(text);
  if (sets && domain === 'sport') {
    push('sets', '组数', Number(sets[1]), sets[0], 0.75);
  }

  // 重量
  const weight = /(\d+(?:\.\d+)?)\s*(kg|公斤)/i.exec(text);
  if (weight) {
    if (domain === 'body') {
      push('weightKg', '体重', Number(weight[1]), weight[0]);
    } else if (domain === 'sport') {
      push('weightKg', '负重', Number(weight[1]), weight[0], 0.7);
    }
  }

  // 睡眠
  if (domain === 'state') {
    const sleep = /睡(?:了)?\s*(\d+(?:\.\d+)?)\s*(小时|h|个?钟头)/i.exec(text);
    if (sleep) push('sleepHours', '睡眠', Number(sleep[1]), sleep[0]);
    const mood = /(开心|不错|还行|一般|低落|烦|焦虑|平静)/.exec(text);
    if (mood) push('mood', '情绪', moodLabel(mood[1]), mood[0], 0.6);
  }

  // 书名
  const book = /《([^》]{1,40})》/.exec(text);
  if (book) {
    push('title', '书名', book[1], book[0]);
  }

  // 地点
  if (domain === 'geo' || domain === 'stage') {
    const place = /(?:去了|搬到|到了|回到)\s*([一-龥]{2,6})/.exec(text);
    if (place) push('place', '地点', place[1], place[0], 0.8);
  }

  // 人物
  if (domain === 'social') {
    const who = /和\s*([一-龥]{1,4}?)\s*(?:一起|吃饭|见面|聊|喝)/.exec(text);
    if (who) push('personName', '对方', who[1], who[0], 0.8);
  }

  // 金额
  const money = /[¥￥]?\s*(\d+(?:\.\d+)?)\s*(元|块|块钱|万元)/.exec(text);
  if (money && domain === 'finance') {
    const v = Number(money[1]) * (money[2] === '万元' ? 10000 : 1);
    push('amount', '金额', v, money[0]);
  }

  // 学习主题
  if (domain === 'skill') {
    const topic = /(?:学|看|啃|复习)了?\s*([一-龥A-Za-z0-9 +#.]{2,20})/.exec(text);
    if (topic) push('name', '主题', topic[1].trim(), topic[0], 0.7);
  }

  return out;
}

function buildClarifications(
  domain: Domain | null,
  fields: AnalysisField[],
  text: string,
): string[] {
  const list: string[] = [];
  if (!domain) {
    list.push('这段描述没有指向任何已知领域');
    return list;
  }

  const paths = new Set(fields.map((f) => f.path));
  const required = requiredOf(domain);

  for (const path of required) {
    if (!paths.has(path)) list.push(`缺少必填字段：${labelOf(path)}`);
  }

  if (domain === 'sport' && !paths.has('sport') && !/跑|游|骑|走|深蹲|硬拉|卧推/.test(text)) {
    list.push('没说是什么运动，默认按「其他」记');
  }
  if (domain === 'reading' && !paths.has('title') && !/《/.test(text)) {
    list.push('没有识别到书名');
  }

  return list;
}

function requiredOf(domain: Domain): string[] {
  const map: Partial<Record<Domain, string[]>> = {
    skill: ['name'],
    reading: ['title'],
    geo: ['place'],
    social: ['personName'],
    finance: ['type', 'amount'],
  };
  return map[domain] ?? [];
}

function pickKind(domain: Domain, text: string, fields: AnalysisField[]): string {
  const kinds = DOMAIN_KINDS[domain];
  const has = (p: string) => fields.some((f) => f.path === p);

  switch (domain) {
    case 'sport': {
      if (/跑/.test(text)) return 'run';
      if (/游/.test(text)) return 'swim';
      if (/骑/.test(text)) return 'cycle';
      if (/走|散步/.test(text)) return 'walk';
      if (/深蹲|硬拉|卧推|训练|组/.test(text)) return 'lift';
      return 'other';
    }
    case 'body':
      return 'weight';
    case 'state':
      return has('sleepHours') ? 'sleep' : 'mood';
    case 'skill':
      return 'skill_practice';
    case 'reading':
      return 'book_read';
    case 'geo':
      return 'visit';
    case 'stage':
      return 'milestone';
    case 'social':
      return 'meet';
    case 'goal':
      return 'goal';
    case 'work':
      return 'project';
    case 'finance':
      return 'expense';
    case 'trend':
      return 'observation';
    default:
      return kinds[0];
  }
}

/* ------------------------------------------------------------------ */

export function domainLabel(domain: Domain): string {
  const map: Record<Domain, string> = {
    state: '状态',
    body: '身体',
    sport: '运动',
    stage: '成长轨迹',
    skill: '学习与技能',
    geo: '地理',
    reading: '阅读',
    finance: '财务',
    social: '人际',
    goal: '目标',
    work: '作品',
    trend: '趋势',
  };
  return map[domain];
}

function labelOf(path: string): string {
  const f = Object.values(policyOf('sport').fields).find((x) => x.path === path);
  if (f) return path;
  const map: Record<string, string> = {
    name: '名称',
    title: '标题',
    place: '地点',
    personName: '对方',
    amount: '金额',
    type: '类型',
  };
  return map[path] ?? path;
}

function moodLabel(word: string): number {
  if (['开心', '不错'].includes(word)) return 4;
  if (['还行', '平静'].includes(word)) return 3;
  if (['一般'].includes(word)) return 3;
  if (['低落', '烦', '焦虑'].includes(word)) return 2;
  return 3;
}

/** 把分析结果转成可落库的 payload */
export function toPayload(analysis: Analysis): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const f of analysis.fields) {
    if (f.path === 'weightKg' && analysis.domain !== 'body') continue;
    payload[f.path] = f.value;
  }
  if (analysis.domain === 'sport' && !payload.sport && analysis.kind) {
    payload.sport = analysis.kind;
  }
  return payload;
}

export { CN_NUM };