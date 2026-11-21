# 日报

每天一份，按兴趣领域整理的学习内容 —— 文章、视频、播客，带核验结论与分级。

由 `.claude/skills/daily-digest/` 那个 skill 生成：在 Claude Code 里说「今天的日报」，
它会走一遍 **采集 → 核验 → 分级 → 编排 → 分析 → 归档**，产出两个文件：

| 文件 | 用途 |
| --- | --- |
| `YYYY-MM-DD.json` | 给应用 —— 在「日报 › 版面 › 导入版面」里选它，就会渲染成报纸版面 |
| `YYYY-MM-DD.md` | 给人 —— 同样内容的 Markdown 镜像 |

## 导入到壹时一

1. 应用里打开「日报」，切到「版面」标签
2. 右上角「导入版面」，选 `日报/YYYY-MM-DD.json`
3. 版面按日期落库；同一天再导入会覆盖

版面里的条目默认收起，点开才展开正文与「与你有关」。

## 配置

在 `.claude/skills/daily-digest/interests.json`：`limit`（每天总条数）、`ranking`（四维权重）、
每个领域的 `name / keywords / dot / feeds`。

应用「日报」页里配好领域和源之后，点「导出订阅配置」就能得到那份文件。

## 校验

写完之后跑一遍：

```bash
node .claude/skills/daily-digest/scripts/check-edition.mjs 日报/2026-11-21.json
```

它会报出栏目数、条目数、分级与核验的分布，以及缺链接、缺日期的条目。
退出码非 0 说明这份版面导不进去。

## 往期

历史 JSON 同时充当「已推过」的账本 —— skill 会扫这里收集推过的链接，不会天天重复推同一条。
