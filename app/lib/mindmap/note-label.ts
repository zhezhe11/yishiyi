/**
 * 导图节点下面那行笔记标题。
 *
 * 节点本身是结构，笔记是它的注解 —— 标题太长会把整张图撑开，
 * 所以截断到 12 个字，超过一条时用 +N 表示还有几条。
 */

export interface NodeNote {
  id: string;
  title: string;
}

const MAX = 12;

export function noteLabel(notes: NodeNote[]): string {
  const first = notes[0];
  if (!first) return '';
  const title = first.title.trim() || '未命名笔记';
  const short = title.length > MAX ? `${title.slice(0, MAX)}…` : title;
  return notes.length > 1 ? `📝 ${short} +${notes.length - 1}` : `📝 ${short}`;
}
