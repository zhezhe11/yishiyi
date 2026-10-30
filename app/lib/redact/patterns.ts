/**
 * 结构化标识符的识别模式与校验位（§26.2）。
 *
 * 设计原则：**宁可漏，不可误伤。**
 * 校验位不过的候选一律放行 —— 否则会把订单号当银行卡打码，
 * 用户会立刻不信任整套系统。
 */

/** 身份证 18 位（带校验位验证） */
export const ID18 =
  /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g;

/** 旧版 15 位身份证 —— 无校验位，只标记不替换 */
export const ID15 = /\b\d{15}\b/g;

/**
 * 手机号（中国大陆）。
 *
 * 不用 lookbehind —— Safari 16.4 以下不支持，
 * 改用 loose 正则 + 手工边界检查，兼容性更好。
 */
export const PHONE = /(?:\+?86[-\s]?)?1[3-9]\d{9}/g;

/** 银行卡号候选 13–19 位，靠 Luhn 过滤 */
export const CARD = /\b\d{13,19}\b/g;

/** 邮箱 */
export const EMAIL =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * 中国详细地址（启发式，会漏，不能当唯一防线）。
 * 省/自治区/市 + 市/区/县 + 路/街/道 + 门牌
 */
export const ADDRESS_CN =
  /[一-龥]{2,8}?(?:省|自治区|市)[一-龥]{2,8}?(?:市|区|县)[一-龥]{2,10}?(?:路|街|道|巷|大道|胡同|弄)[一-龥\d]{1,20}?号?(?:楼|栋|单元|室|层)?\d*室?/g;

/** 金额 —— 保留量级标签，抹去具体值 */
export const MONEY =
  /(?:[¥￥$€£]\s?\d[\d,]*(?:\.\d+)?|(?:\d[\d,]*(?:\.\d+)?)\s?(?:元|块钱|万元|亿元|万|亿))/g;

/* ------------------------------------------------------------------ */
/* 校验位                                                               */
/* ------------------------------------------------------------------ */

/** 中国居民身份证 18 位校验（GB 11643） */
export function isValidCnId(id: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(id)) return false;
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const c = '10X98765432';
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * w[i];
  return c[sum % 11] === id[17].toUpperCase();
}

/** Luhn 校验（银行卡） */
export function luhnOk(s: string): boolean {
  if (!/^\d{13,19}$/.test(s)) return false;
  let sum = 0;
  let alt = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let n = Number(s[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/**
 * 匹配前后是否都不是数字 —— 代替 lookbehind 的兼容写法。
 */
export function isDigitBoundary(text: string, start: number, end: number): boolean {
  const before = start > 0 ? text[start - 1] : '';
  const after = end < text.length ? text[end] : '';
  return !/\d/.test(before) && !/\d/.test(after);
}

/**
 * 金额量级标签：¥12,345 → 「万级」。
 * 保留量级让分析还有用，抹去具体值让隐私保得住。
 */
export function moneyMagnitude(raw: string): string | null {
  const digits = raw.replace(/[^\d.]/g, '');
  if (!digits) return null;
  const n = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  if (n >= 1e8) return '亿级';
  if (n >= 1e4) return '万级';
  if (n >= 1e3) return '千级';
  return '';
}

/* ------------------------------------------------------------------ */
/* 内置敏感词表                                                         */
/* ------------------------------------------------------------------ */

/**
 * 内置敏感术语（可被用户追加与豁免）。
 * 类别决定占位符类型与默认强度。
 */
export const BUILTIN_TERMS: ReadonlyArray<{
  term: string;
  category: 'person' | 'org' | 'loc' | 'secret' | 'custom';
  strength: 'strong' | 'weak';
}> = [
  // 健康与医疗
  { term: '抑郁症', category: 'secret', strength: 'strong' },
  { term: ' bipolar', category: 'secret', strength: 'strong' },
  { term: '双相', category: 'secret', strength: 'strong' },
  { term: ' HIV', category: 'secret', strength: 'strong' },
  { term: '艾滋病', category: 'secret', strength: 'strong' },
  { term: '癌症', category: 'secret', strength: 'strong' },
  { term: '化疗', category: 'secret', strength: 'strong' },
  { term: '住院', category: 'secret', strength: 'strong' },
  { term: '手术', category: 'secret', strength: 'strong' },
  { term: '确诊', category: 'secret', strength: 'strong' },
  { term: '精神科', category: 'secret', strength: 'strong' },

  // 财务困境
  { term: '破产', category: 'secret', strength: 'strong' },
  { term: '欠债', category: 'secret', strength: 'strong' },
  { term: '贷款', category: 'secret', strength: 'weak' },
  { term: '被骗', category: 'secret', strength: 'strong' },
  { term: '被裁', category: 'secret', strength: 'strong' },
  { term: '失业', category: 'secret', strength: 'strong' },
  { term: '房贷', category: 'secret', strength: 'weak' },

  // 身份与处境
  { term: '难民', category: 'secret', strength: 'strong' },
  { term: '低保', category: 'secret', strength: 'strong' },
  { term: '残疾', category: 'secret', strength: 'strong' },

  // 事件
  { term: '离婚', category: 'secret', strength: 'strong' },
  { term: '诉讼', category: 'secret', strength: 'strong' },
  { term: '车祸', category: 'secret', strength: 'strong' },
  { term: '猝死', category: 'secret', strength: 'strong' },
];

/**
 * 机构后缀模式（§26.4 ③）
 */
export const ORG_SUFFIX =
  /[一-龥]{2,6}(?:公司|集团|科技|有限|工作室|银行|证券|保险|医院|大学|学院|研究院|事务所|中心)/g;

/**
 * 职位模式（§26.4 ④）—— 命中即计为准标识符（弱）
 */
export const POSITION_PATTERN =
  /[一-龥]{2,3}(?:总经理|副总经理|总监|经理|主管|工程师|架构师|创始人|合伙人|CEO|CFO|CTO|COO|教授|研究员|主治医师|校长)/g;

/**
 * 专名候选：书名号 / 引号内的内容（§26.4 ②）
 */
export const QUOTED_NAME =
  /[《「『【]([^》」』】]{1,40})[》」』】]|["“”]([^"“”]{1,40})["“”]/g;

/**
 * 地名词典（§26.4 ⑤）。
 * 内置一批常见地级市与城市，用于识别地名占位符。
 * 生产环境应换成完整的压缩地名表（约 40KB）。
 */
export const PLACE_DICT: ReadonlySet<string> = new Set([
  '北京', '上海', '天津', '重庆', '深圳', '广州', '杭州', '南京', '苏州', '成都',
  '武汉', '西安', '长沙', '郑州', '青岛', '大连', '沈阳', '哈尔滨', '济南', '合肥',
  '福州', '厦门', '宁波', '无锡', '温州', '佛山', '东莞', '珠海', '中山', '惠州',
  '昆明', '贵阳', '南宁', '海口', '三亚', '兰州', '西宁', '银川', '乌鲁木齐', '呼和浩特',
  '太原', '石家庄', '长春', '南昌', '徐州', '南通', '常州', '绍兴', '嘉兴', '台州',
  '烟台', '潍坊', '洛阳', '襄阳', '株洲', '湘潭', '唐山', '保定', '廊坊', '泉州',
  '香港', '澳门', '台北', '新加坡', '东京', '首尔', '纽约', '伦敦', '巴黎', '柏林',
  '悉尼', '多伦多', '温哥华', '洛杉矶', '旧金山', '西雅图', '波士顿', '芝加哥',
]);
