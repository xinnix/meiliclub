---
name: 如故 Remo Copilot 侧边栏
description: 干净的驾驶舱 —— 企微侧边栏卡片化工作台设计系统（canon 类目标准）
colors:
  brand-dark: '#2563eb'
  brand-light: '#4b83f0'
  primary: '#2563eb'
  primary-strong: '#1d4ed8'
  primary-weak: '#eff6ff'
  primary-line: 'rgba(37, 99, 235, 0.3)'
  canvas: '#f8fafc'
  bg: '#f3f4f6'
  card: '#ffffff'
  text: '#111827'
  ink-soft: '#374151'
  text-sub: '#6b7280'
  border: '#e5e7eb'
  danger: '#e5484d'
  danger-weak: '#fdeeee'
  accent: '#e8935c'
  accent-weak: 'rgba(232, 147, 92, 0.1)'
  accent-line: 'rgba(232, 147, 92, 0.45)'
  accent-text: '#9a6a1d'
  signal: '#047857'
  signal-tint: '#e7f6ef'
  c-blue-bg: '#eaf3ff'
  c-blue-text: '#0071e3'
  c-teal-bg: '#e7f5f2'
  c-teal-text: '#0e7c6b'
  c-violet-bg: '#f0edfb'
  c-violet-text: '#6350b8'
  c-amber-bg: '#fcf3e3'
  c-amber-text: '#9a6a1d'
  c-green-bg: '#e7f6ef'
  c-green-text: '#059669'
  c-gray-bg: '#f5f5f7'
  c-gray-text: '#6b7280'
  c-red-bg: '#fdeeee'
  c-red-text: '#c93a3e'
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '16px'
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '15px'
    fontWeight: 500
    lineHeight: 1.72
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '15px'
    fontWeight: 600
    lineHeight: 1.4
  subhead:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '14px'
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '11px'
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: '1.2px'
  line-name:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '13px'
    fontWeight: 600
    lineHeight: 1.5
  point:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '13px'
    fontWeight: 400
    lineHeight: 1.6
  control:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '12px'
    fontWeight: 400
    lineHeight: 1.5
  meta:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '11px'
    fontWeight: 400
    lineHeight: 1.5
  micro:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '10px'
    fontWeight: 600
    lineHeight: 1.4
  login-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    fontSize: '20px'
    fontWeight: 600
    lineHeight: 1.4
rounded:
  card: '16px'
  control: '12px'
  send: '9px'
  tag: '4px'
  pill: '999px'
spacing:
  page-seam: '8px'
  card-gap: '14px'
  pad-x: '12px'
  gap: '10px'
  control-gap: '8px'
components:
  card:
    backgroundColor: '{colors.card}'
    rounded: '{rounded.card}'
    padding: '14px'
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '#ffffff'
    rounded: '{rounded.control}'
    height: '44px'
    typography: '14px/600'
  button-send:
    backgroundColor: '{colors.primary}'
    textColor: '#ffffff'
    rounded: '{rounded.send}'
    height: '34px'
    padding: '0 18px'
  button-mini:
    backgroundColor: '{colors.bg}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.control}'
    padding: '7px 12px'
    typography: '12px'
  tab-active:
    textColor: '{colors.text}'
    typography: '16px/600'
  payload:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text}'
    rounded: '{rounded.control}'
    padding: '12px'
  chip:
    backgroundColor: '{colors.card}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.pill}'
    padding: '2px 8px'
    typography: '11px'
  chip-taboo:
    backgroundColor: '{colors.danger-weak}'
    textColor: '{colors.c-red-text}'
    rounded: '{rounded.pill}'
    padding: '2px 8px'
    typography: '11px'
  intent-badge:
    backgroundColor: '{colors.c-amber-bg}'
    textColor: '{colors.c-amber-text}'
    rounded: '{rounded.pill}'
    padding: '2px 8px'
    typography: '11px/600'
  status-receipt:
    backgroundColor: '{colors.card}'
    textColor: '{colors.signal}'
    typography: '12px'
---

# Design System: 如故 Remo Copilot 侧边栏

## Overview

**Creative North Star: 「干净的驾驶舱」**

这是企微聊天工具栏里的 480px webview 工作台：销售边聊边用，界面唯一的任务是把判断和话术最快递到手上。视觉方向为 **卡片化工作台（v5）**——2026-11-06 经用户设计稿拍板，在 canon 工艺基线上回归灰底白卡：浅灰 canvas（#F8FAFC）+ 白卡、16px 大圆角、1px 细边框加轻影、标准控件、系统字体栈。拒绝装饰性世界皮肤与营销化排版——节奏与字号阶梯本身就是工艺，品类惯例全保真执行，不夹带私货。

颜色的纪律就是这套系统的骨架：**蓝只给可点与强调，红只给禁忌与风险，绿只给成功，橙只给告警**。色彩即语义，语义即色彩；蓝色永不装饰，红色永不含糊。层次靠灰底白卡的物理分层 + 边框、轻影与字重阶梯：判断以 14px/400 极浅蓝策略块站住主轴（tinted 块承载，不再裸 16px 大字），话术正文 15px 是全页最大的可读正文，meta 退到 11-12px 灰字，数字一律等宽排印。

**Key Characteristics:**

- 浅灰 canvas #F8FAFC + 白卡（1px #E5E7EB 边框定形，无投影——平面化），卡 16px 圆角、内嵌块 12px
- 蓝 #2563EB = 可点/激活/强调的专用色；实心蓝全页稀缺，转人工态收敛为一屏一个
- ink 三级灰：#111827 / #374151 / #6B7280；数字一律 tabular-nums
- 字号阶梯即层级：15 话术 → 14 正文/策略块/Tab 导航/用户名 → 13 行名/要点 → 12 控件/理由 → 11 meta → 10 角标（20 仅登录页标题）
- 标签一律「低饱和浅底 + 深字」色板（--c-\* 七色族），禁止内联硬编码色
- 小按钮热区外扩 +6px（::after inset），视觉尺寸不变
- P1 红线铸进界面：全部发送经 ww.sendChatMessage 由销售在企微客户端逐条人工确认

## Colors

冷白工作台上的一支蓝笔：中性色承担 95% 的画面，蓝是唯一的高频强调色，红绿橙只做语义信号。

### Primary

- **驾驶舱蓝** (#2563eb，`--brand-dark`/`--primary`)：主交互色——主按钮（主轴「应用」44px、话术「发送」34px）、选中 tab 的 2px 下划线、链接与文字动作、生成态光标。同系两枚衍生：按压加深 #1d4ed8（`--primary-strong`）、浅蓝底 #eff6ff（`--primary-weak`，话术内嵌面板/头像底/选中项底）、蓝色细线 rgba(37,99,235,.3)（`--primary-line`，搜索框 focus 下划线）。

### Secondary

无第二强调色。橙（#e8935c，`--accent`）是告警信号色而非装饰色，见 Tertiary。

### Tertiary（语义信号色）

- **警示红** (#e5484d，`--danger`)：禁忌与风险专用——taboo 依据 chip（浅底 #fdeeee + 深字 #c93a3e）、告警灯红档、跨客户紧急待办的 3px 左缘、错误文案与失败回执。
- **成功绿** (#047857，`--signal`)：仅成功/已完成——发送回执文字、订单已付状态（浅底 `--signal-tint` #e7f6ef）。白底对比度 ≥4.5:1。
- **告警橙** (#e8935c，`--accent`)：告警灯 amber 档（安全顾虑/复购到期，浅底 `--accent-weak` + 深字 `--accent-text` #9a6a1d）与物料页警告条（`--accent-line` 细边）。

### Neutral

- **浅灰** (#f8fafc，`--canvas`)：页面底色，白卡靠边框+轻影浮起其上（v5 灰底白卡回归）。
- **分区灰** (#f3f4f6，`--bg`)：卡内分区底、流式生成中的话术底、小按钮底、类型标签底。
- **墨** (#111827，`--text`)：主文字——判断主文案、话术正文、行名。全页没有任何纯黑以外的第四种深色。
- **深灰** (#374151，`--ink-soft`)：二级文字——判断兜底文案、依据事实。
- **次灰** (#6b7280，`--text-sub`)：meta/占位/分隔标签——section label、时间线日期、行理由、未选中 tab。
- **边框灰** (#e5e7eb，`--border`)：一切描边与行分隔的唯一颜色，1px。

### 低饱和标签色板（--c-\*，浅底+深字成对）

intent 徽章、记忆类型、杂项标签的专用族，同一饱和度规则，禁止绕开色板内联取色：

| 色对   | 底      | 字      | 实际用途                                       |
| ------ | ------- | ------- | ---------------------------------------------- |
| blue   | #eaf3ff | #0071e3 | 意向 HIGH（高意向）                            |
| teal   | #e7f5f2 | #0e7c6b | 记忆类型标签                                   |
| violet | #f0edfb | #6350b8 | 记忆类型标签                                   |
| amber  | #fcf3e3 | #9a6a1d | 意向 CLOSING（最热信号，橙语义）               |
| green  | #e7f6ef | #059669 | 成功类标签                                     |
| gray   | #f5f5f7 | #6b7280 | 中性标签（MEDIUM 意向用 --bg/--ink-soft 同族） |
| red    | #fdeeee | #c93a3e | 禁忌/风险标签（taboo）                         |

### Named Rules

**蓝语 Rule.** 蓝 #2563EB 只给「可点/激活/强调」：主按钮、选中 tab、链接、文字动作、生成态光标。蓝色出现在哪里，哪里就可以点；不可点的东西永不使用蓝色（含浅蓝底 `--primary-weak` 只配可点选中态与话术实体）。`--brand-light` (#4b83f0) 在 :root 声明但当前零引用——渐变亮端的历史遗留，别在新代码里启用它。

**语义三色 Rule.** 红=禁忌/风险/错误，绿=成功/已完成，橙=告警/最热信号。三色只做信号，永不装饰、永不扩大用途；红尤其只出现在销售必须停下看一眼的地方。

**浅底深字 Rule.** 一切 pill 徽章与标签用「低饱和浅底 + 深字」成对取色（--c-\* 色板或语义 weak/text 对），禁止内联硬编码色、禁止高饱和实底小色块。

## Typography

**Display Font:** 系统栈 `-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif`（全站单一栈，即企微 webview 原生渲染字体）
**Body Font:** 同上
**Label/Mono Font:** 无独立字体；数字用 `font-variant-numeric: tabular-nums` 排印

**Character:** 不引入任何自定义字体——canon 的质感来自把系统栈用到企业微信原生水准：层级全靠字重（400/500/600/700）与字号阶梯表达，数字有专门的排印纪律。

### Hierarchy

- **Strategy Brief** (400, 14px, 1.65)：判断主位一句话（LLM 动态产出，情绪解读开头，流式逐字），装在极浅蓝 tinted 圆角块（rgba(37,99,235,.05) 底、12px 圆角、10px 12px 内边距）里——策略块是页面的意见主体，不加粗、靠底色分块。
- **Body** (500, 15px, 1.72)：话术正文——最大的可读正文，销售要逐字念给客户听的内容配最高的阅读优先级。
- **Title** (600, 15px/13px)：客户名（15px）、货源行名（13px）、菜单项名（13px）、tab（13px/500）。
- **Subhead** (400, 14px, 1.65)：判断兜底文案（LLM 未产出时降级显示的规则 detail）、正文基准（body 元素 14px/1.5）。
- **Label** (600/500, 11-12px)：section label（11px/600，letter-spacing 1.2px）、meta（11-12px/400）、依据 chip、行程读数（11px tabular-nums）、时间线日期。10px 仅限「商品/券」类型角标（`--bg` 底灰字）。

### Named Rules

**排印纪律 Rule.** 数字一律 `tabular-nums`（行程三数、价格、时间线日期）；层级靠字重与字号阶梯（16→15→14→13→11/12），不靠换字体、不靠颜色数量、不加装饰性排版。meta 主动退灰（#6b7280）退小（11-12px），把画面让给判断与话术。

## Layout

单列画布模型：`#root` max-width **480px** 居中，`min-height: 100dvh`（企微移动 webview 地址栏收展时 vh 跳变，dvh 跟随可视高度）。无栅格、无断点——窄栏里纵向流就是全部布局。

间距是双层的（token 服务旧路由，cockpit 页层有意识地收窄）：

- **主面板页层（.cx）**：左右页缝 **8px**（卡壳自带 12px 内缩，页层再收 12px 会让窄栏左右共吃 54px）、卡片间距 **10px**。
- **token 层（旧路由：登录/交接/物料）**：`--pad-x` 12px、`--gap` 10px、底部预留 32px。
- **卡壳内边距**：12px（身份条上 10px；「现在」卡 12px 12px 14px；递过去/推荐 12px 12px 6px；记录展开体 12px 14px）。
- **控件间距**：动作行 gap 8px、chip/徽章 gap 5-6px、读数行 gap 8px。

结构顺序即故事：双 Tab（跟进｜推荐，sticky 顶栏）→ 别的客户一行提示 → 身份条（卡头「全景画像」+「更新于 X 前」meta；默认=概览段落（对全部画像条目的连续总结，3 行 clamp 速读）→ 禁忌红标签行（TABOO 记忆 chips，点击只读弹窗溯源）→ 「展开画像条目（N）」=条目列表，每条带形成时间+权重指示（红线红/重要琥珀，风险置顶→at 新→旧））→ 「实时心理洞察」（意图胶囊 + 「洞察已实时更新」小字 → 心理三格仪表 → 策略块 → 依据 chips）→ 「即时应答与话术」（常驻贴对话输入框 → 起草主按钮 → 话术产出物 + 回执内嵌）→ 「客户动态记忆」（折叠一行「N 次会话 · N 单 · N 条记忆」，展开成记忆/订单/会话/标签四节渐进展开；记忆不上移画像卡——2026-11-10 拍板，标签节承载客观归因 chips：活码/渠道/人工带「·X前」、行为标签实时推导不带时间）。焦点时刻是递送：话术块贴着动作按钮，判断到递送一卡闭环。

## Elevation & Depth

**边框优先，无影平面。** 深度只靠 1px #E5E7EB 边框勾出卡的轮廓，卡片不再带投影（--shadow-card 置 none，恢复轻影只改 token 一行）。没有彩色阴影、没有大范围弥散影。记忆详情弹窗（2026-11-10）启用浮层影 token（--shadow-float + --overlay-bg 遮罩）。

### Shadow Vocabulary

- **卡影**（`0 1px 3px rgba(17, 24, 39, 0.06)`，`--shadow-card`）：一切卡壳（身份条/现在/递过去/推荐/记录头与展开体）的标配，与 1px 边框成对出现。
- **浮层影**（`0 2px 6px rgba(0, 0, 0, 0.06), 0 14px 34px -8px rgba(0, 0, 0, 0.26)`，`--shadow-float`）：深阴影，标记浮层与纸面的分离；现使用者=记忆详情弹窗（.cx-modal-card）。
- **行分隔**（`inset 0 1px 0 #E5E7EB`）：货源行之间的内阴影式分隔线，行间不画实体线、靠间距分组时省略。

### Named Rules

**边框优先 Rule.** 分层永远先加 1px 边框、再考虑轻影；重影只配浮层。灰底白卡（v5）：浅灰 canvas 上白卡自己站住，卡内分区仍用 --bg 灰底内嵌块。

## Shapes

半径五档，卡与元素两级为主：

- **16px（卡，`--radius`）**：一切卡壳的圆角——身份条、洞察卡、应答卡、推荐、记录。
- **12px（元素，`--radius-sm`）**：按钮、输入框、内嵌面板、菜单、小按钮、行尾动作的统一圆角。
- **9px（唯一例外）**：话术「发送」34px 高实心钮的专属圆角，比元素档略饱满。
- **4px（角标，tag 档）**：「商品/券」10px 类型角标的微圆角。
- **999px（pill）**：意向徽章、状态灯、依据 chip。

线条语言：描边一律 1px #E5E7EB；紧急待办用 3px 红色左缘（唯一的粗线条，标记「另一件事很急」）。图标一律 1.8-2.4 stroke 的内联 SVG 线性图标（13-14px），chevron 是唯一的展开/收起指示，open 态旋转 90°。

**热区外扩机制**：小按钮（文字动作/复制/不用/行尾动作等）用 `::after { position: absolute; inset: -6px }` 把可点范围四向外扩 6px，视觉尺寸不变——窄栏密排下缓解误触，密排间隙轻度重叠可接受。新小控件一律继承这条。

## Components

### 卡壳（Card Shell）

- **Shape:** 16px 圆角、1px #E5E7EB 边框、卡影、内边距 14px。
- **Background:** 纯白（`--card`）。卡内分区底用 `--bg`。
- **Shadow Strategy:** `--shadow-card` 轻影，见 Elevation。
- 内部结构：`cx-label`（11px/600 灰字 section label）→ 内容 → 动作行。

### 主按钮（Primary Action）

- **两形态:**「洞察」（主轴动作）与「查看会话上下文」（转人工分支）共用 `.cx-primary` 基座（12px 圆角、14px/600）。
- **洞察（`cx-insight`，2026-11-10 改版）:** 34px 高、**实心蓝 `--primary` 白字**（按压加深 `--primary-strong`）、**靠右**（`margin-left:auto` 不加宽）、眼睛图标（16px）——「看懂她」的语义（铅笔的「起草」感已弱化）；贴对话后文案变「按这段起草」，生成中显示阶段文案。主轴唯一的实心蓝。
- **查看会话上下文:** 44px 高、flex:1 通栏、淡蓝底（`--primary-weak`）+ 蓝字 + 1px 蓝描边——中间动作降权。
- **纪律:** 实心蓝是稀缺资源——「洞察」与话术「发送」之外不再造实心蓝；转人工态主操作独占一行、次操作（完成接待/忽略）退成文字，**一屏一个实心蓝**。

### 话术面板（Payload）

- **Shape:** 12px 圆角内嵌面板，极浅灰底 `--canvas` 无边框，padding 12px，并入「即时应答与话术」卡底部且与卡内输入框/按钮同宽——动作行分隔线之上「发送」实心蓝居左，换一版/不用文字钮居右；正文 13px/500。
- **内容:** meta 行（「话术」10px 类型角标蓝变体 + 来源 meta 11px 灰字（「AI 起草」/「跟进」））+ 正文 15px/500/1.72 墨字。
- **生成态:** 底色退灰为 `--bg`，正文尾随 2×13px 蓝色光标（0.9s steps 闪烁）；生成完成后按钮组浮出。
- **动作:** 「发送」实心蓝（34px/9px 圆角，按压缩放 0.97）+ 换一版/不用两个文字按钮（12px 灰字，热区外扩）。2026-11-10 二次拍板：发送 = ww.sendChatMessage 递企微客户端**弹确认窗**，不主动发、销售点「发送」才进会话（与推荐卡商品/券同链路）；编辑态（textarea 改稿）同日移除——SDK 无写聊天输入框能力，改稿在企微确认窗撤回后于输入框手打（此前「采纳=剪贴板复制」版实测手机端无感知被否）。SDK 确认窗即 P1 红线的人工确认环节。

### 回执通道（Status Receipt）

递出/失败统一走一条状态行（`cx-status`）：成功用成功绿 #047857、失败用标签红 #c93a3e——**同一通道、不同语义色**，成功回执如「已递出，请在企微客户端内确认发送」明确指向 P1 的人工发送环节。文案即回执，不弹 toast、不加图标。

### Tabs（双 Tab）

- **Shape:** 顶通栏 flex，gap 22px，底部 1px #E5E7EB 通栏线。
- **默认:** 13px/500 次灰 #6b7280。**选中:** 墨字 #111827 + 2px #2563EB 下划线（margin-bottom -1px 压在线上）——canon 的选中态是墨字+蓝线，**无填充、无胶囊、无背景**。
- **刷新按钮（cx-refresh）:** 跟进 Tab 选中时出现在导航条右端（margin-left auto），`icon-btn` 18px 线性旋转箭头、次灰 hover 墨字——推荐 Tab 不显示（其数据随挂载天然新鲜）。语义：跟进区数据（任务+画像）不随 Tab 切换重挂载，切回即静默刷新 + 此按钮显式兜底。

### 当前客户待办卡（Current Task Card）

- **背景:** v5 把待办融进「现在」判断后，销售反馈「跳到当事人会话就找不到任务了」——判断融入保留，另恢复一张可见卡。**双通道：判断融入（insight/依据 chips）+ 卡片可见**，互不替代。
- **Shape:** 顶部条之下、身份条之上的一张**淡蓝卡**（`--primary-weak` 底 + `--primary-line` 蓝细边 + `--radius-sm` 圆角）——**匹配当前对话即特殊展示**，与顶部 OthersStrip 白底行形成「眼前这件事」的视觉分层；头行 = 类型角标（`cx-kind`）+ 客户名主体（`cx-curtask-who` 12px/600 蓝）+ 完整标题（13px/600、`overflow-wrap: anywhere` 永不省略号）+ 相对时间（11px 次灰）；note 次行 12px。
- **接待流（2026-11-10 三改）:** 「AI 接待」按钮（替代旧「回复/换一条」，cx-mini 次灰小钮）→ 任务进**「接待中」**（`cx-receiving` 蓝变体状态 pill：`--primary-weak` 底 + #2563EB 字 + 5px 蓝点，生成中蓝点 cx-pulse 脉冲）→ 草稿生成进下方「即时应答与话术」队列（meta「AI 接待」，置顶于「AI 起草」卡之前；发送/换一版/不用同话术卡语义：发送=ww.sendChatMessage 递企微确认窗 + adopted=true 上报，换一版=force 重生成，不用=退回未接待态可重来）。**收尾全人工**：「完成接待」（sent，跟进成功口径）/「忽略」（dismissed）点击才关任务，发送草稿不自动关。**接待中是会话内前端态**（DB 不动，仍 PENDING）：切客户即清，再点「AI 接待」秒回缓存草稿（generateFollowup 缓存语义不变）。复购任务「发卡」直达推荐 Tab，接待前后都可用；「忽略」接待前后都可用。
- **边界:** ESCALATION 与任务接待卡共用 finishTask 通道（完成接待/忽略），但 ESCALATION 不走此卡（转人工接管卡在「现在」区，带 完成接待/忽略）。
- **边界:** ESCALATION 不走此卡（转人工接管卡在「现在」区，带 完成接待/忽略）。

### Pill 徽章与状态灯（Badges & Lamp）

- **意向徽章:** 11px/600、2px 8px、999px 圆角，热度阶梯 CLOSING（amber 浅底深字）> HIGH（blue）> MEDIUM（--bg 底深灰字）> LOW/UNKNOWN（透明底次灰字）。
- **状态灯（cx-lamp）:** 999px pill + 5px 圆点，红档（#fdeeee 底/#c93a3e 字/#e5484d 点）=禁忌/转人工/投诉，amber 档=#e8935c 点 =安全顾虑/复购到期。只在有风险时出现，无风险不占位。
- **类型角标（cx-kind）:** 10px/600、4px 圆角、--bg 底灰字；话术角标蓝变体（`--primary-weak` 底 + #2563EB 字）。

### 依据 chips（Evidence Chips）

11px、2px 8px、999px 圆角白底细边 chip，一行横排溢出隐藏、右缘 12px 渐隐（mask-image）提示还有内容——不打省略号。taboo 依据换红浅底（边框透明）。点整行展开完整事实列表（8px 圆角白卡、12px 逐条、taboo 条目红字）。chip 是「可引用的事实」，不是装饰标签。

### 货源行（Source Row）

两行栅格（名称/价格/动作 + 理由）：`auto 1fr auto auto` 列、10px 类型角标、13px/600 行名、12px tabular 价格、行尾蓝色文字动作（「发卡/发券」12px/500，热区外扩）、11px 灰字理由跨满第二行。行间用 inset 1px 分隔线，理由行靠间距分组。搜索框是通栏透明输入（「搜别的商品」placeholder），focus 时顶边线变蓝。

### 心理读数条（Psych Row）

心理读数三格仪表：灰底内嵌块三等分，每格「标签（10px 次灰）+ 数值语义词（11px/600 等宽）+ 6px 圆角条」，中性填充 `--primary` 蓝；维度越线（焦虑 ≥0.65／价敏 ≥0.7／信任 ≤0.4，阈值对齐结论引擎）时条转 `--accent` 橙、读数换警示词（偏高/比价/待建）、标签加深——**图形+色彩双编码，哪个亮看哪个**。数据来自意图分析的 LLM 实时产出，缺失时整组不渲染。数据是「信号」不是「结论」：橙色只是把需要注意的维度标出来，怎么应对由 LLM 策略块说。

### 贴对话输入框（Paste Box）

常驻「现在」卡顶部——接住对话的第一公民，不再是折叠入口。`rows=1` 起步，输入时 JS auto-grow 撑高，CSS `max-height: 120px + overflow-y: auto` 封顶（约 5 行）；placeholder「把她刚说的话贴进来；不贴就按最近的会话判断」明示空输入走最近会话。focus 时边框变蓝（`--primary-line`），8px 圆角、1px #E5E7EB 细边、白底。提交后清空内容、输入框保留；Enter 换行不提交（贴对话需要多行）。

### 小按钮 / 文字按钮（Mini & Text Buttons）

- **Mini:** 12px、7px 12px、8px 圆角、--bg 底深灰字（primary 变体实心蓝；plain 变体纯文字）；按压 scale 0.96 + 底色加深。
- **Text:** 12px 次灰、热区外扩、按压浮灰 rgba(0,0,0,.05)。次级动作一律退成文字，不造第二个方块。

## Do's and Don'ts

### Do:

- **Do** 蓝色即语义：蓝出现在哪里哪里就可点；新交互态（选中/链接/生成中）从 #2563EB / #1d4ed8 / #eff6ff 三件套取色
- **Do** 标签从 --c-\* 浅底深字色板取成对颜色，语义色（红绿橙）只做信号
- **Do** 数字一律 `tabular-nums`；行程读数、价格、时间线日期三处是范本
- **Do** 小按钮继承 `::after inset: -6px` 热区外扩；新小控件不带热区的算没写完
- **Do** 回执走统一状态行（绿成功/红失败），成功文案必须指向企微客户端内的人工确认
- **Do** 层次先加 1px #E5E7EB 边框再考虑轻影；卡影固定 `--shadow-card` 不加码

### Don't:

- **Don't** 引入任何自动/批量发送路径——P1 红线：全部发送经 `ww.sendChatMessage` 由销售在企微客户端逐条人工确认，界面不得出现绕过逐条确认的入口或暗示（页脚常驻「发送经企微客户端逐条人工确认」）
- **Don't** 蓝色作装饰——非可点/非强调的位置（标题、背景、插图、分割线）不出现 #2563EB
- **Don't** 内联硬编码色值——一切颜色走 :root token 或 --c-\* 色板
- **Don't** 用灰底白卡区分层次（canon 已废除），也别给卡加第二档阴影
- **Don't** 为次级动作造第二个实心方块——次动作用文字按钮/行尾词，转人工态一屏只留一个实心蓝
- **Don't** 引入自定义字体或装饰性排版（大写 kicker、斜体强调、字距拉伸）——canon 的工艺在字号阶梯与留白里
