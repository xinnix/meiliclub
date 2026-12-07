---
name: 美丽俱乐部 · 企微侧边栏 Copilot
description: 销售驾驶舱 × 小程序同源 —— 品牌紫 × 青柠 × 玻璃卡的美导工作台设计系统
colors:
  bg: '#f6f5f8'
  paper: '#ffffff'
  glass: 'rgba(255, 255, 255, 0.92)'
  ink: '#2a2a2e'
  ink-2: '#5c5c64'
  mute: '#6f6f78'
  purple: '#6e47b0'
  purple-deep: '#57368e'
  purple-light: '#8b64c4'
  lilac: '#efe8f7'
  lilac-line: '#d2c2e8'
  lime: '#b7c85a'
  lime-deep: '#6b7a2a'
  lime-ink: '#4d5817'
  lime-soft: '#e8edc8'
  rule: '#e6e6ec'
  cta: '#1c1c22'
  success: '#0f7b52'
  danger: '#e5484d'
  accent: '#e8935c'
typography:
  title:
    fontFamily: "Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif"
    fontSize: '15px'
    fontWeight: 700
    lineHeight: 1.4
  name:
    fontFamily: "Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif"
    fontSize: '17px'
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '14px'
    fontWeight: 400
    lineHeight: 1.65
  script:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '14px'
    fontWeight: 500
    lineHeight: 1.75
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '11px'
    fontWeight: 600
    lineHeight: 1.4
rounded:
  card: '20px'
  card-secondary: '16px'
  control: '12px'
  pill: '999px'
spacing:
  page-seam: '8px'
  card-gap: '10px'
  pad-x: '12px'
  control-gap: '8px'
components:
  glass-card:
    backgroundColor: '{colors.glass}'
    border: '1px solid rgba(210, 194, 232, 0.45)'
    rounded: '{rounded.card}'
    shadow: '0 8px 22px rgba(79, 61, 120, 0.06)'
  insight-card:
    backgroundColor: 'linear-gradient(180deg, #f8f5fb, #efe8f7)'
    border: '1px solid rgba(210, 194, 232, 0.6)'
    rounded: '{rounded.card}'
  button-primary:
    backgroundColor: '{colors.cta}'
    textColor: '#ffffff'
    rounded: '{rounded.pill}'
    height: '36px'
    typography: '13px/600'
  button-secondary:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.purple}'
    border: '1px solid {colors.lilac-line}'
    rounded: '{rounded.pill}'
    height: '44px'
  chip:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink-2}'
    border: '1px solid rgba(210, 194, 232, 0.75)'
    rounded: '{rounded.pill}'
    padding: '2px 9px'
    typography: '11px'
  payload:
    backgroundColor: '{colors.lilac}'
    border: '1px solid rgba(210, 194, 232, 0.5)'
    rounded: '{rounded.control}'
    padding: '12px'
---

# Design System: 美丽俱乐部 · 企微侧边栏 Copilot

## Overview

**Creative North Star: 「认得她，也帮得上你」**

这是企微聊天工具栏里的 480px 销售工作台：美导边聊边用，界面唯一的任务是把判断与话术最快递到手上。视觉语言在 2026-12-07 换装，**与顾客端小程序同源**（SSOT：`apps/miniapp/DESIGN.md`）：冷灰紫画布（#F6F5F8）、玻璃拟态白卡（白 92% + lilac 细描边 + 紫灰环境光）、品牌紫负责 AI/服务/可点、青柠负责机会/收益、衬线字标与标题、黑 pill 终态按钮。

这仍然是「驾驶舱」而不是营销页：色彩是语义，不是装饰。紫出现在哪里，哪里就可点或是 AI 在场；柠只在「机会/价值」处点亮；红只给禁忌与转人工；绿只给成功回执。层次靠玻璃卡的分层、字重阶梯与留白，不靠彩色阴影与装饰排版。

**Key Characteristics:**

- 冷灰紫 canvas #F6F5F8 + 玻璃白卡（白 92% / lilac 细边 / 紫灰环境光 / 20px 圆角）
- 品牌紫 #6E47B0 = 可点 / 激活 / AI；青柠 #B7C85A = 机会 / 收益；红=风险，绿=成功
- 衬线只给标题、客户名与字标（Georgia → Noto Serif SC 系统回退栈）；正文/控件系统栈
- 黑 pill CTA（#1C1C22）只给终态动作：洞察、发送、打开聊天；一屏最多两个
- 顶栏 serif `meiliclub` 字标 + 双 Tab（选中 = 品牌紫 + 紫下划线）
- 洞察卡用 lilac 渐变底（AI/服务语义），卡内判断块/仪表块浮白
- 按压即回应：可点元素缩放 0.97/0.98 或降透明度，200ms
- 小按钮白 pill + lilac 描边；触控热区外扩 +6px 的纪律保留
- P1 红线不变：全部发送经 `ww.sendChatMessage` 由销售在企微客户端逐条人工确认

## Colors

冷灰紫的单一世界：画布与墨色都带紫灰偏移，品牌紫是唯一的高饱和主色，青柠只做机会语义点缀。

### Primary

- **品牌紫** (#6E47B0)：可点与强调——主 Tab 选中态、链接、文字动作、焦点环、AI 在场信号。深端 **#57368E**（按压/深态），亮面 **#8B64C4**（渐变亮端，仅 AI 图标与悬浮件）。浅紫底 **lilac #EFE8F7** 用于 AI/服务语义块（洞察卡、话术面板、当前待办），描边 **lilac-line #D2C2E8**。

### Secondary

- **青柠** (#B7C85A)：机会/收益语义——定向「待成交（CLOSING）」徽章、后续可扩展到积分/到账类提示。深端 **#6B7A2A**，墨端 **#4D5817** 用于柠底上的文字；浅底 **lime-soft #E8EDC8**。

### Tertiary

- **警示红** (#E5484D)：禁忌、转人工、失败回执、风险要点。浅底 #FDEEEE + 深字 #C93A3E。
- **成功绿** (#0F7B52)：发送成功、已完成；浅底 #E8F5EF，白底对比度 ≥4.5:1。
- **告警橙** (#E8935C)：唯一的暖色例外——安全顾虑/复购到期告警灯、心理读数越线、物料页警告条。只做信号，不做装饰。

### Neutral

- **冷灰紫** (#F6F5F8)：页面底色；顶栏用 95% 半透明 + blur。
- **纸白** (#FFFFFF)：玻璃卡芯（实际以 92% 白呈现）、输入框、内嵌白块。
- **墨** (#2A2A2E)：主文字；**次文字** (#5C5C64)：句子级辅助；**弱灰** (#6F6F78)：11–12px meta 的可读性下限（比小程序 mute 深一档，小字号专用）。
- **发丝线** (#E6E6EC)：行分隔与中性描边。
- **CTA 黑** (#1C1C22)：主按钮实底、发送按钮、会话气泡用户端。

### Named Rules

**紫即语义 Rule.** 紫只给「可点 / 激活 / AI」：链接、选中 Tab、焦点、AI 在场火花、洞察卡。不可点的东西不用紫。

**双色语义 Rule.** 紫管 AI/服务，柠管机会/收益。不给洞察卡用柠底，不给「待成交」用紫徽章。青柠合计不超过一屏的一成。

**暖橙例外 Rule.** 橙不是第二品牌色，只保留给告警灯、心理越线与物料警告条；不扩散到按钮、标签或背景。

## Typography

**Display / Title Font:** 衬线回退栈 `Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif`
**Body Font:** 系统栈 `-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif`

**Character:** 不加载网络字体。衬线只承担标题与名字：顶栏 `meiliclub` 字标、卡片标题（15px/700）、客户名（17px/700）、弹窗主题、交接页昵称、区块大标题。正文、话术、控件、输入框一律系统栈。数字一律 `tabular-nums`。

### Hierarchy

- **Title** (700, 15px, 1.4)：卡片标题、`meiliclub` 字标（衬线）。
- **Name** (700, 17px, 1.4)：当前客户名（衬线）。
- **Body** (400, 14px, 1.65)：判断兜底、画像段落、正文基准。
- **Script** (500, 14px, 1.75)：话术正文——销售要逐字念的内容，全页最高的可读优先级。
- **Label** (600, 11px)：section label、chip、角标；meta 11–12px 弱灰。

### Named Rules

**衬线纪律 Rule.** 衬线只给标题与名字，不进入话术正文、按钮、输入框与 meta；层级靠字重与字号，不靠换字体。

**可读性地板 Rule.** 句子级文字 ≥13px 且用 #5C5C64 或更深；11–12px 仅限 meta/角标，颜色不浅于 #6F6F78；弱灰不用于话术正文。

## Layout

单列画布模型：`#root` max-width **480px** 居中，`min-height: 100dvh`。无栅格、无断点。

- **页层（.cx）**：左右 8px 页缝，卡片间距 10px，底部 32px。
- **卡壳内边距**：14–16px；身份条 14px 16px；洞察/应答卡 16px。
- **顶栏**：sticky，半透明冷灰紫 + blur；serif `meiliclub` 字标 + 双 Tab + 刷新。
- **结构顺序**：跟进｜推荐 → 工作状态条 → 别的客户一行 → 当前待办卡（lilac）→ 全景画像 → 实时心理洞察（lilac）→ 即时应答与话术 → 客户动态记忆 → P1 页脚。

## Elevation & Depth

**玻璃拟态为主，光为配角。** 深度靠材质：白 92% 卡芯 + lilac 细描边 + 紫灰环境光。不堆黑影、不用彩色阴影。

### Shadow Vocabulary

- **玻璃光**（`0 8px 22px rgba(79, 61, 120, 0.06)`，`--shadow-card`）：一切玻璃卡壳的默认光。
- **洞察光**（`0 10px 26px rgba(79, 61, 120, 0.07)`）：lilac 洞察卡的专属光。
- **浮层影**（`0 2px 6px rgba(28,28,34,.06), 0 16px 36px -10px rgba(79,61,120,.32)`）：记忆详情弹窗等浮层。

### Named Rules

**玻璃分层 Rule.** 内容卡默认玻璃白；AI/服务语义卡（洞察、当前待办、话术面板）用 lilac 底；标签/按钮用白 pill。三者描边同族（lilac 45–75% 透明度）。

## Shapes

圆润克制，半径四档：

- **20px（主卡）**：身份条、洞察卡、应答卡、记录卡、推荐卡、材料区。
- **16px（次级卡）**：当前待办、材料列表卡、任务卡。
- **12px（控件/内嵌块）**：输入框、内嵌块、建议推送、弹窗摘录。
- **999px（pill）**：主/次按钮、chip、徽章、状态灯、标签。

线条语言：描边一律 1px；行分隔为发丝线 #E6E6EC；紧急待办保留 3px 红色左缘。图标为 1.8–2.4 stroke 内联 SVG，chevron 是唯一展开指示。

**按压反馈：** 主按钮 scale(0.97)；小按钮 scale(0.96)；内容卡降透明度；文字动作浅紫底；一律 200ms ease。

## Components

### 卡壳（Glass Card）

- **Shape:** 20px 圆角、1px lilac 描边、玻璃光、内边距 14–16px。
- **Background:** `rgba(255,255,255,0.92)`；卡内分区用 `--bg` 或 lilac。
- 卡头：serif 15px 标题 + 右对齐 meta。

### 顶栏与双 Tab

- **Shape:** sticky、半透明 canvas、blur(10px)。
- **品牌字标:** serif 15px/700 紫字 `meiliclub`，不参与交互。
- **Tab:** 15px/500 弱灰；选中 = 紫字 + 2px 紫下划线（无填充）。刷新按钮右端，次灰 hover 墨字。

### 身份卡（全景画像）

- 玻璃卡；头像 lilac 底 + lilac-line 圈 + 紫字；客户名 serif 17px；意向徽章（CLOSING 柠 / HIGH 紫 / MEDIUM 灰 / LOW 透明）；告警灯红档/橙档 pill；行程行 tabular-nums。
- 禁忌 chips：红浅底深字，点击开只读弹窗。

### 洞察卡（实时心理洞察）

- **lilac 渐变底** + lilac 描边（AI/服务语义）。
- 心理三格：白玻璃内嵌块，紫条；越线维度橙条 + 警示词。
- 判断块：白玻璃内嵌块，14px/1.65，流式光标紫色。
- 依据 chips：白 pill + lilac 描边；taboo 红浅底。

### 应答卡（即时应答与话术）

- 玻璃白卡；贴对话输入框 `--bg` 底，focus 转白 + 紫描边。
- 主操作：**黑 pill「洞察」**（36px，白字，眼睛图标，letter-spacing 1px），靠右。
- 转人工态：白 pill「查看会话上下文」通栏（紫字 + lilac 描边），次要动作退成文字。
- 话术产出物：**lilac 面板** + lilac 描边；「话术」紫 chip + 来源 meta；正文 14px/1.75；动作行上方发丝线；**黑 pill「发送」** + 右侧「换一版/不用」文字钮。回执走统一状态行（绿成功 / 红失败）。

### 当前待办卡

- lilac 底 + lilac 描边 + 16px 圆角；类型 chip（紫底紫字）/客户名紫字/标题墨字/相对时间 meta。
- 动作：白 pill「AI 接待」「发卡」；「完成接待/忽略」文字钮；接待中 = 白 pill + 紫点脉冲。

### Pill 徽章与状态灯

- 意向徽章 11px/600：CLOSING = lime-soft/lime-ink；HIGH = lilac/紫；MEDIUM = --bg/ink-soft；LOW = 透明/弱灰。
- 状态灯：999px pill + 5px 圆点；红档 = 禁忌/转人工/投诉，橙档 = 安全顾虑/复购到期。
- 类型角标（`cx-kind`）：10px/600、6px 圆角、lilac 底紫字。

### 依据 chips / 标签 chips

- 11px 白 pill + lilac 描边；一行横排，右缘 12px 渐隐；taboo 红浅底。
- 标签节复用同一 chip，带「·X前」归因时间。

### 货源行（推荐 Tab）

- 玻璃卡；标题 serif 15px；行 = 类型 chip / 名称 13px 600 / 价格 tabular / 行尾紫字动作（发卡/发券）；理由 11px 弱灰独占第二行；行间发丝线；搜索为通栏输入，focus 顶线转紫。

### 记录卡（客户动态记忆）

- 单卡玻璃；头行 serif 标题 + 11px meta + chevron；展开体内层手风琴，节头 13px/600 墨字，节间发丝线；记忆行 `--bg` 底，禁忌红浅底。

### 弹窗（记忆溯源）

- 遮罩紫灰近黑 45%；玻璃白卡 20px 圆角；serif 主题；摘录块 `--bg`；浮层影。

### 交接页 / 物料页

- 交接：昵称 serif 18px、意向 lilac pill、黑 pill「打开聊天窗口」、玻璃任务卡 + 键值行（label 11px 弱灰 / 值 13px 墨灰）。
- 物料：玻璃区卡 + 内嵌 `--bg` 块；列表卡白底 lilac 描边；按钮白 pill / 黑 pill 主操作。

## Do's and Don'ts

### Do:

- **Do** 新样式引用 token：颜色用 `--primary/--lilac/--lime/--cta` 与 `--c-*` 色板，圆角用 `--radius` 三档
- **Do** 衬线只给标题与名字；正文与话术保持系统栈
- **Do** 把黑 pill 留给终态动作（洞察/发送/打开聊天），其余用白 pill + lilac 描边
- **Do** 标签用「浅底 + 深字」，CLOSING 用柠、HIGH 用紫
- **Do** 数字一律 `tabular-nums`；小按钮保留 `::after inset:-6px` 热区外扩
- **Do** 回执走统一状态行（绿成功/红失败），成功文案指向企微客户端内人工确认

### Don't:

- **Don't** 复活旧蓝 #2563EB / 冷白 #F8FAFC / 白卡无描边的旧驾驶舱皮肤
- **Don't** 引入纯黑文字或第四种墨色；墨色只有 #2A2A2E（CTA 黑只做底）
- **Don't** 用黑色重阴影表达层级；阴影从紫灰家族取色
- **Don't** 给 AI/服务卡用柠底，给机会/收益用紫——遵守双色语义
- **Don't** 引入自定义网络字体或装饰性排版
- **Don't** 绕过 `ww.sendChatMessage` 自动/批量发送——P1 红线：全部发送经企微客户端逐条人工确认
