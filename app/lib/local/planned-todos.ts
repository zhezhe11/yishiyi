/**
 * 计划 → 待办。
 *
 * 记录和待办的分界是时间：已经发生的是 record，准备做的是 todo。
 * 模型只给出计划文本，板块归属用少量确定规则兜底；完成待办后，
 * 才由 todo-actions 写成对应板块的历史记录。
 */

import { addTodo, listTodos, type TodoRow } from '@/lib/db/todos';
import type { DbClient } from '@/lib/db/client';
import { DOMAIN_KINDS, type Domain } from '@/lib/domain/types';

export interface PlannedTodo {
  id: string;
  title: string;
  domain: Domain;
  kind: string;
}

/** 计划文本的板块推断只覆盖明确的动作，不给模糊句子乱归板块 */
export function planDomain(text: string): Domain {
  if (/复习|学习|学会|课程|背单词|练习.*技能|多元分析|agent/i.test(text)) return 'skill';
  if (/阅读|读书|看书|读完|书单/.test(text)) return 'reading';
  if (/跑步|跑|有氧|健身|练肩|练背|练腿|游泳|骑行|力量训练|爬山|徒步|球|瑜伽/.test(text)) return 'sport';
  if (/写作|发布|演讲|项目|作品|代码|编程/.test(text)) return 'work';
  if (/旅行|出差|去.*玩|搬家|城市/.test(text)) return 'geo';
  if (/记账|预算|还款|缴费|投资|理财/.test(text)) return 'finance';
  if (/睡觉|睡眠|休息|冥想|情绪/.test(text)) return 'state';
  if (/体重|体脂|称重/.test(text)) return 'body';
  if (/见.*朋友|打电话|联系|聚会|拜访/.test(text)) return 'social';
  return 'goal';
}

export function planKind(text: string, domain: Domain): string {
  if (domain === 'sport') {
    if (/跑步|跑|有氧/.test(text)) return 'run';
    if (/游泳/.test(text)) return 'swim';
    if (/骑行/.test(text)) return 'cycle';
    return 'other';
  }
  if (domain === 'skill') return 'skill_practice';
  if (domain === 'reading') return 'book_read';
  if (domain === 'goal') return 'goal';
  return DOMAIN_KINDS[domain][0];
}

export function cleanPlanText(text: string): string {
  return text
    .trim()
    .replace(
      /^(?:(?:我)?(?:将来|将要|以后|回头|明天|后天|下周[一二三四五六日天]?|下个月|明年|今晚|晚上|下午|早上|待会儿?|稍后|接下来|准备|打算|计划|需要|要|去)[，,\s]*)+/,
      '',
    )
    .replace(/[。！!]+$/g, '')
    .trim()
    .slice(0, 200);
}

function sameTitle(a: string, b: string): boolean {
  return a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();
}

function openDuplicate(todos: TodoRow[], title: string, domain: Domain): boolean {
  return todos.some((t) => !t.done_at && t.domain === domain && sameTitle(t.title, title));
}

/**
 * 把模型给出的计划文本加入待办。重复打开同名待办不会重复创建。
 * 返回实际新增的待办，界面可以明确告诉用户「加入了几件」。
 */
export async function addPlannedTodos(
  db: DbClient,
  args: { userId: string; plans: string[] },
): Promise<PlannedTodo[]> {
  const existing = await listTodos(db, { userId: args.userId });
  const added: PlannedTodo[] = [];

  for (const raw of args.plans) {
    const title = cleanPlanText(raw);
    // 问题不是待办；空文本和过长模型解释也不进待办
    if (!title || title.length < 2 || /[?？]$/.test(title)) continue;

    const domain = planDomain(title);
    const kind = planKind(title, domain);
    if (openDuplicate(existing, title, domain) || added.some((t) => sameTitle(t.title, title))) {
      continue;
    }

    const { id } = await addTodo(db, {
      userId: args.userId,
      title,
      domain,
      kind,
    });
    added.push({ id, title, domain, kind });
  }

  return added;
}
