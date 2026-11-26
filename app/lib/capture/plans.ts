/**
 * 「未来动作」的确定性兜底。
 *
 * 拆词模型偶尔不按约定给 followUps —— 一句「我将要复习多元分析」就只剩
 * 一条没有待办的记录。这里在模型没给计划时，从原文里捞明确表达的未来动作。
 *
 * 规则刻意保守：只认时间词或意愿词开头的动作句；问句、推测、条件、否定一律跳过。
 * 宁可漏一条（用户自己加待办只要几秒），也不要把「明天可能会下雨」写进待办。
 */

/** 这些词出现就不当计划：问句、猜测、条件、否定 */
const NOT_A_PLAN = /[?？]|要不要|是不是|该不该|如果|要是|也许|可能|大概|未必|不一定|别忘|不用|不必/;

/** 时间词 + （可选的意愿词）+ 动作 */
const TIME_LEAD = new RegExp(
  '(?:我)?(?:将来|将要|以后|回头|明天|后天|大后天|下周[一二三四五六日天]?|下个月|明年|' +
    '今晚|晚上|下午|早上|待会儿?|稍后|接下来)(?:要|得|会|想|就|去)?\\s*(.+)',
);

/** 意愿词开头：要 / 打算 / 准备 / 计划 / 需要 */
const WILL_LEAD = /^(?:我)?(?:要|打算|准备|计划|需要)(?:去)?\s*(.+)/;

/** 从句切分：句号、分号、问号、换行、逗号都算断点 */
const CLAUSE_SPLIT = /[。！!；;？?\n，,]/;

export function extractFuturePlans(text: string): string[] {
  const out: string[] = [];

  for (const clause of text.split(CLAUSE_SPLIT)) {
    const raw = clause.trim();
    if (!raw || NOT_A_PLAN.test(raw)) continue;

    const match = raw.match(TIME_LEAD) ?? raw.match(WILL_LEAD);
    // 「后天也要复习」里的「也」不属于动作
    const action = match?.[1]?.trim().replace(/^(?:[也就还再都]*)(?:要|得|会|想|就|去)?/, '').trim();
    if (!action || action.length < 2) continue;

    out.push(action.slice(0, 60));
  }

  return [...new Set(out)];
}
