---
name: wechat-cover
description: 为 landing 思考系列文章生成公众号图文封面（1800×766 · 2.35:1）的完整流程：frontmatter 自动排版、依赖自检、布局实测、唯一文件名视觉核验、周更归档。触发方式：/wechat-cover、「给公众号文章生成封面 / 出公众号封面 / 补封面图」，以及任何涉及 marketing/tools/wechat-cover.mjs 或 marketing/weekly/*/wechat/*-cover.png 的操作。
---

# wechat-cover · 公众号封面生成管线

为 landing 思考系列文章（`apps/landing/content/articles/*.md`）产出公众号图文封面 **`<slug>-cover.png`（1800×766 · 2.35:1 · PNG）**，与正文 HTML 同期归档到 `marketing/weekly/<期>/wechat/`。

首例真源：`marketing/weekly/2026-W44/wechat/private-domain-growth-trap-cover.png`（2026-10-26，视觉 QA pass）；存量三张见 W41/W43/W44 各期 wechat/。

## 流程（五步）

### 1. 生成

```bash
node marketing/tools/wechat-cover.mjs <slug>   # 任意目录可跑（路径按脚本位置推导）→ marketing/wechat/<slug>-cover.png
```

自动读文章 SSOT（`apps/landing/content/articles/<slug>.md`，只读）：`series`+`order` → 顶部胶囊；`title` → 特大标题（按首个全角逗号切分，后半句品牌蓝强调）；`tldr`（缺省 fallback `description`）→ 副标两行（CSS line-clamp 截断）。**封面不新造文案，全部来自文章元数据**。

**工具自包含于 marketing/（gitignore 覆盖，不入开发库）**：零仓库依赖——frontmatter 用脚本内置轻量解析（只取标量字段），不 import apps/landing 的任何包；文章 SSOT 只作输入读取。

### 2. 依赖自检（失败再修）

唯一外部依赖是 puppeteer-core，经 /tmp/video-tools 解析（环境级，非仓库）。报「puppeteer-core 不可用」时：

- /tmp 被清（重启会清）：`mkdir -p /tmp/video-tools && cd /tmp/video-tools && npm i puppeteer-core`
- 锚点坑（2026-10-26 实测）：/tmp/video-tools 常只有裸 node_modules 没有 package.json，`createRequire` 锚点必须落在**真实存在的文件**上——脚本已按 `node_modules/puppeteer-core/package.json` fallback 探测，改脚本时别退回固定锚 `/tmp/video-tools/package.json`。

### 3. 布局实测（不可省）

长标题两行时 tldr 会被压低、与底部分割线贴线。脚本会把渲染源留在 `/tmp/wechat-cover-<slug>.html`——用 puppeteer 量 getBoundingClientRect：`.tldr` bottom 与 `.foot` top 间距 **≥30px**；贴线（<30px）则给模板 `.mid` 加 `padding-bottom` 后重生成再量。

### 4. 视觉核验

上传抽验必须用**唯一文件名**（CDN 按内容寻址，同名文件命中旧缓存会返回旧图造成误判）。检查项：胶囊编号 / 标题蓝强调 / tldr 两行完整 / logo 底栏齐全；无裁切、无贴线、无乱码错字；长标题（>12 字）换行自然不断词。

### 5. 归档与台账

- 移入本期 `marketing/weekly/<期>/wechat/`，与 `<slug>-minimal.html` 同目录。
- publish.md 的公众号步骤补「封面上传本期 wechat/<slug>-cover.png」。

## 硬规则（违反必返工）

1. 封面文案只取 frontmatter（series / order / title / tldr），不另行撰写——封面与文章 SSOT 单源，改字先改文章。
2. 品牌变量与 landing / xhs / 抖音封面同源（ink #1D1D1F · accent #0071E3 · tint #EAF3FF · 纸底 #F7F5F1），不引入新色。
3. 画幅固定 1800×766（2.35:1 公众号标准比例），勿改。
4. 视觉结论以实测为准：布局量 getBoundingClientRect + 唯一文件名抽验，不以单次目测或小模型一句话为准。

## 关联

- 正文 HTML：`apps/landing/scripts/wechat-html.mjs`（minimal 风格、可粘贴后台、正文无外链）。
- 两者同属周更甲分支产物，产出台账见 `docs/ROADMAP.md`「思考·系列短文」行与 `marketing/weekly/<最新期>/publish.md`。
