#!/usr/bin/env node
/**
 * 校验一份日报版面 JSON。
 *
 * 与应用里的 `app/lib/digest/edition.ts` 同一套规则，但**自包含** ——
 * skill 目录拷到哪都能跑。
 *
 * 用法：
 *   node scripts/check-edition.mjs 日报/2026-11-21.json
 *
 * 输出：栏目数、条目数、缺链接/缺日期的条目。
 * 硬错误（没有日期、既无头条也无栏目）退出码 1。
 */

import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法：node scripts/check-edition.mjs <版面.json>');
  process.exit(2);
}

let raw;
try {
  raw = JSON.parse(readFileSync(file, 'utf-8'));
} catch (err) {
  console.error(`读不了这个文件：${err.message}`);
  process.exit(1);
}

const root = raw?.edition ?? raw;
const errors = [];
const warnings = [];

/* ── 硬性 ── */

if (!root || typeof root !== 'object') {
  console.error('不是一个对象');
  process.exit(1);
}

if (typeof root.date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(root.date)) {
  errors.push('缺少 date（形如 2026-11-21）');
}

const columns = Array.isArray(root.columns) ? root.columns : [];
if (columns.length === 0 && !root.headline) {
  errors.push('既没有 columns 也没有 headline —— 不像一份版面');
}

/* ── 条目 ── */

const items = [];
if (root.headline) items.push({ where: 'headline', item: root.headline });
columns.forEach((c, ci) => {
  if (!c?.title) warnings.push(`columns[${ci}] 没有 title，这一栏会被丢掉`);
  for (const it of Array.isArray(c?.items) ? c.items : []) {
    items.push({ where: `columns[${ci}]「${c?.title ?? ''}」`, item: it });
  }
});

let missingUrl = 0;
let missingTitle = 0;
const levels = {};
const verdicts = {};

for (const { where, item } of items) {
  if (!item || typeof item !== 'object') {
    warnings.push(`${where}：有一个不是对象的条目`);
    continue;
  }
  if (!item.title) {
    missingTitle += 1;
    warnings.push(`${where}：有条目没有 title，会被丢掉`);
  }
  if (!item.url) {
    missingUrl += 1;
    warnings.push(`${where}「${item.title ?? '?'}」：没有 url —— 界面上会标成「未核验」`);
  }
  levels[item.level ?? '?'] = (levels[item.level ?? '?'] ?? 0) + 1;
  verdicts[item.verdict ?? '?'] = (verdicts[item.verdict ?? '?'] ?? 0) + 1;
}

/* ── 报告 ── */

console.log(`文件：${file}`);
console.log(`日期：${root.date ?? '（缺）'}  ${root.weekday ?? ''}  ${root.issue ?? ''}`);
console.log(`栏目：${columns.length} 个 · 条目：${items.length} 条`);
console.log(`分级：${JSON.stringify(levels)}`);
console.log(`核验：${JSON.stringify(verdicts)}`);

if (missingUrl) console.log(`缺链接：${missingUrl} 条`);
if (missingTitle) console.log(`缺标题：${missingTitle} 条`);

if (warnings.length) {
  console.log('\n提醒：');
  for (const w of warnings.slice(0, 20)) console.log(`  · ${w}`);
  if (warnings.length > 20) console.log(`  … 还有 ${warnings.length - 20} 条`);
}

if (errors.length) {
  console.error('\n错误：');
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}

console.log('\n✓ 可以导入壹时一（日报 › 版面 › 导入版面）');
