---
name: wechat-cover
description: 为 landing 思考系列文章生成公众号图文封面的完整流程：一次产出 2.35:1 大图（1800×766）+ 1:1 方形分享图（1080×1080），版面只留大标题+系列胶囊+logo、不放小字；含依赖自检、auto-fit 防溢出、唯一文件名视觉核验、周更归档。触发方式：/wechat-cover、「给公众号文章生成封面 / 出公众号封面 / 补封面图」，以及任何涉及 marketing/tools/wechat-cover.mjs 或 marketing/weekly/*/wechat/*-cover*.png 的操作。
---

# wechat-cover · 公众号封面生成管线

为 landing 思考系列文章（`apps/landing/content/articles/*.md`）产出公众号图文封面，与正文 HTML 同期归档到 `marketing/weekly/<期>/wechat/`。**一次跑出两张**：

- `<slug>-cover.png` — 1800×766 · 2.35:1（订阅号消息列表 / 文章页大图）
- `<slug>-cover-square.png` — 1080×1080 · 1:1（转发 / 朋友圈 / 聊天分享小图；标题落在正中 2.35:1 安全横带内，编辑器只能同图两裁时单传这张也不丢字）

新版首例真源：`marketing/weekly/2026-W45/wechat/private-domain-tool-trap-cover*.png`（2026-11-02，四档尺寸视觉 QA 全过）。旧版（带 tldr 副标小字）存量见 W41/W43/W44，勿再效仿。

## 版面原则（2026-11-02 改版，违反必返工）

**只留三个元素：大标题 + 系列胶囊 + logo 底栏。** tldr 副标、右上品牌字、底部 slogan 等小字一律不放——它们在信息流（约 500px 宽）尚且勉强，在转发缩略图（约 200px）里根本看不清，只会变成噪点（用户 2026-11-02 拍板：「小字还不如不要，直接用大标题」）。

标题排版：按首个全角逗号换行堆叠，前句墨色、后句品牌蓝（#0071E3）强调；无逗号则自然换行。字号脚本内建 auto-fit（超高/超宽自动缩，最小 56px），输出行带 ⚠️ 表示溢出未解决，必须人工修。

## 流程（五步）

### 1. 生成

```bash
node marketing/tools/wechat-cover.mjs <slug> [outdir]   # 任意目录可跑（路径按脚本位置推导）→ 默认 marketing/wechat/ 下两张 PNG
```

自动读文章 SSOT（`apps/landing/content/articles/<slug>.md`，只读）：`series`+`order` → 顶部胶囊；`title` → 大标题。**封面不新造文案，全部来自文章元数据**。

**工具自包含于 marketing/（gitignore 覆盖，不入开发库）**：零仓库依赖——frontmatter 用脚本内置轻量解析（只取标量字段），不 import apps/landing 的任何包；文章 SSOT 只作输入读取。

### 2. 依赖自检（失败再修）

唯一外部依赖是 puppeteer-core，经 /tmp/video-tools 解析（环境级，非仓库）。报「puppeteer-core 不可用」时：

- /tmp 被清（重启会清）：`mkdir -p /tmp/video-tools && cd /tmp/video-tools && npm i puppeteer-core`
- 锚点坑（2026-10-26 实测）：/tmp/video-tools 常只有裸 node_modules 没有 package.json，`createRequire` 锚点必须落在**真实存在的文件**上——脚本已按 `node_modules/puppeteer-core/package.json` fallback 探测，改脚本时别退回固定锚 `/tmp/video-tools/package.json`。

### 3. 溢出检查（脚本内建）

auto-fit 在渲染时自动跑，控制台输出最终字号；出现「⚠️ 溢出未解决」必须处理（通常为超长无逗号标题，考虑在文章侧把 title 写出逗号断点，或手动改 /tmp/wechat-cover-<slug>[-sq].html 的字号后重截）。

**断行防拆词（2026-11-09 修复的回归点）**：按逗号堆叠的每行必须 `white-space:nowrap`（`.title .ln`）。不加则方形版超宽时会在词中间折行（实测「消/息」被拆、留孤字「息，」），且 auto-fit 只测整块高度不触发缩号；加了 nowrap 超宽自动走缩字号（118→110px 实测）。改模板时勿删该规则。

### 4. 视觉核验（真实尺寸，不可省）

上传抽验必须用**唯一文件名**（CDN 按内容寻址，同名文件命中旧缓存会返回旧图造成误判）。四档都看：

1. 两张原图：胶囊编号 / 标题逗号堆叠+蓝强调 / logo 底栏齐全；无裁切、无贴线、无乱码错字；**无小字残留**。
2. 真实尺寸模拟：`sips -Z 500 <slug>-cover.png`（信息流）、`sips -Z 200 <slug>-cover-square.png`（聊天转发缩略图）——标题必须仍可读；方形版另确认标题完整落在正中 2.35:1 横带（宽 × 42.6%）内。

### 5. 归档与台账

- 两张 PNG 一起移入本期 `marketing/weekly/<期>/wechat/`，与 `<slug>-minimal.html` 同目录。
- publish.md 的公众号步骤写明：大图传 `-cover.png`，1:1 分享图传 `-cover-square.png`（编辑器支持分别设置则单独上传；只能同图两裁则以 square 版为源图裁中部横带）。

## 硬规则（违反必返工）

1. 封面文案只取 frontmatter（series / order / title），**tldr/description 不上封面**——封面与文章 SSOT 单源，改字先改文章。
2. 版面只留大标题 + 系列胶囊 + logo 底栏，不加任何小字（含 slogan、品牌长尾句）。
3. 品牌变量与 landing / xhs / 抖音封面同源（ink #1D1D1F · accent #0071E3 · tint #EAF3FF · 纸底 #F7F5F1），不引入新色。
4. 画幅固定两种：1800×766（2.35:1）与 1080×1080（1:1），勿改。
5. 视觉结论以实测为准：auto-fit 输出 + 真实尺寸缩略抽验，不以单次目测或小模型一句话为准。

## 关联

- 正文 HTML：`apps/landing/scripts/wechat-html.mjs`（minimal 风格、可粘贴后台、正文无外链）。
- 两者同属周更甲分支产物，产出台账见 `docs/ROADMAP.md`「思考·系列短文」行与 `marketing/weekly/<最新期>/publish.md`。
