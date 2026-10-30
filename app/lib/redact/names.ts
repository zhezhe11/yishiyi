/**
 * 中文专名识别（§26.4）。
 *
 * 中文没有空格分词，纯正则不可靠。这里按可靠性分层：
 *   ① 用户词典      → 最准（在 terms.ts 里）
 *   ② 书名号/引号内 → 高
 *   ③ 机构后缀      → 中高
 *   ④ 职位模式      → 中（计为弱准标识符）
 *   ⑤ 地名词典      → 中高
 *   ⑥ AI 语义守卫   → 仅 trusted 接入点可用
 *
 * 诚实说明：⑤ 的内置地名词典只覆盖常见地名；⑥ 才能识别
 * "我老家在 XX 县 XX 村"这类。⑥ 不可用时（第三方中转站）靠 ① 兜底。
 */

import {
  ORG_SUFFIX,
  PLACE_DICT,
  POSITION_PATTERN,
  QUOTED_NAME,
} from './patterns';

export type NameKind = 'org' | 'loc' | 'position' | 'quoted';

export interface NameFinding {
  start: number;
  end: number;
  kind: NameKind;
  text: string;
}

function pushAll(
  out: NameFinding[],
  text: string,
  re: RegExp,
  kind: NameKind,
): void {
  // 正则带 /g 是有状态的，每次用前重置 lastIndex
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    out.push({ start: m.index, end: m.index + m[0].length, kind, text: m[0] });
  }
}

/**
 * 识别文本中的专名候选。
 */
export function detectNames(text: string): NameFinding[] {
  const out: NameFinding[] = [];

  // ② 引号 / 书名号内的专名
  QUOTED_NAME.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = QUOTED_NAME.exec(text)) !== null) {
    const inner = m[1] ?? m[2] ?? '';
    const offset = m[0].indexOf(inner);
    if (!inner || offset < 0) continue;
    out.push({
      start: m.index + offset,
      end: m.index + offset + inner.length,
      kind: 'quoted',
      text: inner,
    });
  }

  // ③ 机构后缀
  pushAll(out, text, ORG_SUFFIX, 'org');

  // ④ 职位
  pushAll(out, text, POSITION_PATTERN, 'position');

  // ⑤ 地名词典
  for (const place of PLACE_DICT) {
    let idx = text.indexOf(place);
    while (idx !== -1) {
      out.push({
        start: idx,
        end: idx + place.length,
        kind: 'loc',
        text: place,
      });
      idx = text.indexOf(place, idx + place.length);
    }
  }

  return out;
}
