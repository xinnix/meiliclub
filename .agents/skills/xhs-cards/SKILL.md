---
name: xhs-cards
description: 从一篇文章/主题产出小红书图文物料的完整流程：标题公式选型（联动 dbs-xhs-title）、正文小红书化改写、6 类页面原型卡片组（1080×1440 @2x）、puppeteer 渲染、溢出修复、visual-judge 视觉验收门、note.md 发布文案包。触发方式：/xhs-cards、「做成小红书物料/小红书卡片/小红书图文/把这篇做成小红书/出一套小红书图」，以及任何涉及 marketing/xhs-*/ 目录操作。
---

# xhs-cards · 小红书图文物料管线

从一篇已有文章（通常是 landing 思考系列 `apps/landing/content/articles/*.md`）或一个主题，产出可直接发布的小红书笔记物料：**卡片组 PNG（4-7 张，3:4 竖版 2160×2880）+ note.md 发布文案包（标题表/正文/标签/发布说明）**。

首例真源：`marketing/weekly/2026-W43/xhs/`（思考系列第 2 篇，2026-10-21，视觉门 6/6 pass；2026-10-21 前产出、现居 weekly 分期目录）。骨架样式已验收，**改文案不改样式**。

## 开工前先读

- `references/page-patterns.md` —— 六类页面原型：何时选哪张、每张的设计参数与文案密度红线。**排卡片结构前必读**。
- `references/copywriting.md` —— 标题公式选型规则（联动 dbs-xhs-title）、正文改写四原则、标签池。**写任何对外文案前必读**。

## 流程（八个阶段）

### 1. 定选题与素材

输入通常是一篇 SSOT 文章。先提取：核心论点（1 句）、最强场景/故事、最有冲击力的数字或对比、文末行动项。这些分别对应封面钩子、聊天模拟页、数字对撞页、行动卡页的原料。**文章里没有强数字/强场景时不要硬造**，改选其他原型。

### 2. 标题选型（先于做图）

调用 dbs-xhs-title 技能按公式库选型，产出 4 个左右候选（主推 + 备选），硬约束：≤20 字（含标点）、张力至少命中 2 项（对比反差/具体数字/悬念/冲突/结果承诺）、**留悬念不说答案**。主推标题决定封面钩子文案，两者可以不同（封面更场景化）。选型结果记入 note.md 的标题表（含公式编号溯源）。

### 3. 排卡片结构

从 `references/page-patterns.md` 的原型库选 4-7 张：**P1 封面钩子与 P6 行动卡+品牌 CTA 必备**，中间按内容选 2-5 张（对比/聊天模拟/编号清单/数字对撞）。顺序即论证链：场景 → 现象 → 病因 → 根因 → 解法动作。

### 4. 落盘与套骨架

```bash
mkdir -p marketing/xhs-<slug>/
cp .agents/skills/xhs-cards/templates/cards.html marketing/xhs-<slug>/
cp .agents/skills/xhs-cards/templates/render.mjs marketing/xhs-<slug>/
```

cards.html 顶部注释即原型速查。改内容时全局样式不动；删页保留 footer dots 数量与页码的同步修改。**周更定时任务改落 `marketing/weekly/<期>/xhs/`**（2026-10-21 起，目录内布局相同）；交互式产出默认仍落 `marketing/xhs-<slug>/`。

### 5. 渲染与溢出修复

```bash
cd marketing/xhs-<slug> && node render.mjs
```

- 依赖：puppeteer-core 解析自 `/tmp/video-tools/node_modules` + 本机 Chrome；`/tmp` 被清空时在物料目录 `pnpm i puppeteer-core` 后直跑（Chrome 路径写在脚本里）。
- 每页打印 `overflow:true|false`。**true 必修**：优先砍文案；砍不动时给该 `<section class="page">` 加 `tight` 类（P6 行动卡）或 `dense` 类（chat 页 ≥4 条消息），都是模板 CSS 尾部的收紧覆盖组，勿调全局字号防回归其他页。chat 页砍文案顺序：aside 三行并两行 → 标题单行化 → lead 一行化。
- 渲染前自检两处历史坑：`.assert`/`.interact` 的 margin-bottom 还在（≥40px，防贴页脚）；短行居中文本无末字孤行（`<br>` 控制断行）。

### 6. 视觉验收门（不可省）

用 Agent 工具派 visual-judge（documents:visual-judge）审全部卡片，每张一行 JSON verdict。**fail 必修后重渲，再把改动页发回同一 agent 复核至全 pass**。判官证据里有具体像素间距/裁切描述，按证据修，不猜。

### 7. note.md 发布文案包

含四块：**标题表**（主推+备选+公式溯源）、**正文**（≤1000 字，改写规则见 copywriting.md，与图内文字互补不重复）、**标签**（10 个左右）、**发布说明**（首图必须 card-01、上传顺序、栏目感延续）。模板见 references/copywriting.md 的正文范例结构。

### 8. 台账与提交

- 物料目录已被 gitignore（marketing 整目录不跟踪），**全部本地留存**，只把 ROADMAP 营销获客线表格补一行（目录、日期、卡片构成、验收结论）。
- git 只提交 ROADMAP：`docs(roadmap): <slug> 小红书卡片组台账回写`。

## 硬规则（违反必返工）

1. 标题 ≤20 字且公式可溯源，不准自由发挥（dbs-xhs-title 是公式匹配器）。
2. 正文与图内文字**互补不重复**：图讲结构骨架，文补细节与情绪；全重复=用户划走，全缺失=图看不懂。
3. 视觉门一票制：visual-judge 全 pass 才算交付；修复只复核改动页，但回归由判官判定，不自判。
4. overflow:true 不许放行；底部贴页脚、末字孤行是两大高发返工点，渲染前自检。
5. 品牌变量（ink/accent/accent-tint）与 landing 同源，不引入新色；LogoMark SVG 内联在模板里。
6. 数据引用须来自源文章（含出处如 Miller 7±2），不造数。
