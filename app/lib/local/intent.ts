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

export type InputIntent = 'record' | 'chat';

/** 结合用户手动选的模式，得出这次该怎么处理 */
export function resolveIntent(
  text: string,
  mode: 'auto' | InputIntent,
): InputIntent {
  if (mode !== 'auto') return mode;
  return looksLikeQuestion(text) ? 'chat' : 'record';
}
