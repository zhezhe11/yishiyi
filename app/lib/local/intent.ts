/**
 * 「这句话是记录还是提问？」的粗判。
 *
 * 只是路由用的，判错不要紧：
 *   · 判成记录但模型发现不是 → capture 返回 not_a_record，自动落到对话
 *   · 判成提问但用户其实想记 → 输入框旁边可以手动切成「记录」
 *
 * 所以这里宁可简单，不搞大而全的意图分类。
 */

/** 问句的强信号：问号、句尾的语气词、疑问词 */
const QUESTION = /[?？]|吗[？?]?\s*$|什么|多少|哪些|哪个|怎么|为什么|如何|有没有|是不是|几[次条本天个位]/;

export function looksLikeQuestion(text: string): boolean {
  return QUESTION.test(text);
}

/**
 * 「这句话要不要联网查外部」的粗判。
 *
 * 只认问句或明确指令：
 *   · 「最近 AI 编程工具有什么新东西」→ 问句 + 外部信号
 *   · 「查一下最近的热点」→ 指令
 *   · 「我今天研究了 Rust」→ 陈述句，仍然当记录
 * 判错也不要紧：用户可以手动切到「研究」。
 */
const EXTERNAL =
  /(新闻|热点|趋势|榜单|排行|行业|领域|市场|政策|监管|动向|前景|赛道|局势|形势|最新(发布|进展|消息|版本)|研究|深度|核实|确认一下|真的吗|发布了什么|上线了|开源了|有什么新|值得读|跟踪|盯一下|进展)/;

/** 问的是「查过的日报」，不是自己的记录，也不是实时联网 */
const DIGEST = /(日报|简报|情报|今天查过|最近查过|联网查过|检索过)/;

export function looksLikeDigest(text: string): boolean {
  return DIGEST.test(text);
}
const IMPERATIVE = /^(帮我)?(查一下|查查|搜一下|搜搜|研究一下|研究下|跟踪一下?|关注一下?)/;
/** 明确在问自己的数据时，即便用了「查一下」也不走联网 */
const SELF_DATA = /(我的|记录|待办|练了|读了|花了|体重|睡眠)/;

export function looksLikeResearch(text: string): boolean {
  const t = text.trim();
  // 跟踪清单的增删查，明确指令，直接走 agent
  if (
    /^(跟踪|关注|盯着)\s*[:：]?/.test(t) ||
    /(看看|检查|查查).{0,6}(跟踪|关注)/.test(t) ||
    /(取消|停止|不再)(跟踪|关注)/.test(t)
  ) {
    return true;
  }
  if (IMPERATIVE.test(t)) return !SELF_DATA.test(t);
  if (!EXTERNAL.test(t)) return false;
  return looksLikeQuestion(t);
}

export type InputIntent = 'record' | 'chat' | 'agent' | 'digest';

/** 结合用户手动选的模式，得出这次该怎么处理 */
export function resolveIntent(
  text: string,
  mode: 'auto' | Exclude<InputIntent, 'agent'> | 'research',
): InputIntent {
  if (mode === 'research') return 'agent';
  if (mode === 'record' || mode === 'chat') return mode;
  // 问日报时读归档，不要拿去联网，也不要当成查记录
  if (looksLikeDigest(text)) return 'digest';
  if (looksLikeResearch(text)) return 'agent';
  return looksLikeQuestion(text) ? 'chat' : 'record';
}
