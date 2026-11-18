/**
 * 从一条记录里抽出它提到了哪些实体。
 *
 * **只用规则，不用模型**：策略里早就声明了每个域哪些字段是身份性的
 * （`geo.place`、`reading.title`、`skill.name`……），照着抽就是确定性的 ——
 * 免费、离线、可复现，也不会像模型那样编一个不存在的书名。
 *
 * 抽不出来的（备注里随口提到的地名、人名）就留给以后 —— 那时候再上模型或
 * `[[链接]]` 也不迟。
 */

import type { EntityType } from '@/lib/domain/types';

export interface EntityRef {
  type: EntityType;
  name: string;
  /** 怎么提到的：place / person / author / book / topic / org / project */
  role: string;
}

/** 太长的多半是句子而不是名字 */
const MAX_NAME = 40;

type Payload = Record<string, unknown>;

function str(p: Payload, key: string): string | null {
  const v = p[key];
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > MAX_NAME) return null;
  return s;
}

/**
 * 域 → 抽哪几个字段。
 *
 * 每个条目：`[字段, 实体类型, role]`。
 * 刻意只抽「这个名字本身就是个东西」的字段 —— 比如 `stage.role`（职位）不抽，
 * 因为「高级工程师」不是一个能反查的实体，抽出来只会把图撑成一堆孤立节点。
 */
const RULES: Record<string, Array<[string, EntityType, string]>> = {
  geo: [['place', 'place', 'place']],
  social: [['personName', 'person', 'person']],
  reading: [
    ['title', 'book', 'book'],
    ['author', 'person', 'author'],
  ],
  skill: [['name', 'skill', 'topic']],
  stage: [['org', 'company', 'org']],
  work: [['title', 'project', 'project']],
};

export function extractEntities(
  domain: string,
  payload: Payload,
  title?: string | null,
): EntityRef[] {
  const rules = RULES[domain];
  if (!rules) return [];

  const out: EntityRef[] = [];
  const seen = new Set<string>();

  for (const [path, type, role] of rules) {
    const name = str(payload, path);
    if (!name) continue;
    // 同一个实体在一条记录里只留一次
    const key = `${type}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, name, role });
  }

  void title;
  return out;
}

/** 实体类型的中文名 —— 界面上显示用 */
export const ENTITY_LABEL: Record<EntityType, string> = {
  skill: '技能',
  book: '书',
  person: '人',
  place: '地点',
  project: '项目',
  company: '公司',
  school: '学校',
  topic: '关键词',
};
