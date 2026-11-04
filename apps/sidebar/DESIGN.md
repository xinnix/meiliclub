---
name: 如故 Remo Copilot 侧边栏
description: 干净的驾驶舱 —— 企微侧边栏白底工作台设计系统（canon 类目标准）
colors:
  brand-dark: '#2563eb'
  brand-light: '#4b83f0'
  primary: '#2563eb'
  primary-strong: '#1d4ed8'
  primary-weak: '#eff6ff'
  primary-line: 'rgba(37, 99, 235, 0.3)'
  canvas: '#ffffff'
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
    fontSize: '20px'
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: '-0.2px'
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
rounded:
  card: '10px'
  control: '8px'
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
    padding: '12px'
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '#ffffff'
    rounded: '{rounded.control}'
    height: '44px'
    typography: '15px/600'
  button-send:
    backgroundColor: '{colors.primary}'
    textColor: '#ffffff'
    rounded: '{rounded.send}'
    height: '34px'
    padding: '0 18px'
  button-ghost:
    backgroundColor: '{colors.card}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.control}'
    height: '44px'
    padding: '0 12px'
  button-mini:
    backgroundColor: '{colors.bg}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.control}'
    padding: '7px 12px'
    typography: '12px'
  tab-active:
    textColor: '{colors.text}'
    typography: '13px/500'
  payload:
    backgroundColor: '{colors.primary-weak}'
    textColor: '{colors.text}'
    rounded: '{rounded.control}'
    padding: '10px 12px 9px'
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

这是企微聊天工具栏里的 480px webview 工作台：销售边聊边用，界面唯一的任务是把判断和话术最快递到手上。视觉方向为 **canon（类目标准）**——2026-11-04 经 decision page 拍板，工艺基线与**企业微信/微信**同气质（生态原生质感）：白 canvas + 白卡、1px 细边框加轻影、标准控件、系统字体栈。拒绝装饰性世界皮肤与营销化排版——节奏与字号阶梯本身就是工艺，品类惯例全保真执行，不夹带私货。

颜色的纪律就是这套系统的骨架：**蓝只给可点与强调，红只给禁忌与风险，绿只给成功，橙只给告警**。色彩即语义，语义即色彩；蓝色永不装饰，红色永不含糊。层次不靠灰底堆叠（旧版灰底白卡已废除），靠边框、轻影与字重阶梯：结论 20px 墨字站住主轴，话术正文 15px 是全页最大的可读正文，meta 退到 11-12px 灰字，数字一律等宽排印。

**Key Characteristics:**

- 白 canvas + 白卡（1px #E5E7EB 边框 + 0 1px 3px rgba(17,24,39,.06) 轻影），无灰底分层
- 蓝 #2563EB = 可点/激活/强调的专用色；实心蓝全页稀缺，转人工态收敛为一屏一个
- ink 三级灰：#111827 / #374151 / #6B7280；数字一律 tabular-nums
- 字号阶梯即层级：20 结论 → 15 话术 → 14 正文 → 13 行名 → 11-12 meta
- 标签一律「低饱和浅底 + 深字」色板（--c-\* 七色族），禁止内联硬编码色
- 小按钮热区外扩 +6px（::after inset），视觉尺寸不变
- P1 红线铸进界面：全部发送经 ww.sendChatMessage 由销售在企微客户端逐条人工确认

## Colors

冷白工作台上的一支蓝笔：中性色承担 95% 的画面，蓝是唯一的高频强调色，红绿橙只做语义信号。

### Primary

- **驾驶舱蓝** (#2563eb，`--brand-dark`/`--primary`)：主交互色——主按钮（主轴「应用」44px、话术「发出去」34px）、选中 tab 的 2px 下划线、链接与文字动作、生成态光标。同系两枚衍生：按压加深 #1d4ed8（`--primary-strong`）、浅蓝底 #eff6ff（`--primary-weak`，话术内嵌面板/头像底/选中项底）、蓝色细线 rgba(37,99,235,.3)（`--primary-line`，搜索框 focus 下划线）。

### Secondary

无第二强调色。橙（#e8935c，`--accent`）是告警信号色而非装饰色，见 Tertiary。

### Tertiary（语义信号色）

- **警示红** (#e5484d，`--danger`)：禁忌与风险专用——taboo 依据 chip（浅底 #fdeeee + 深字 #c93a3e）、告警灯红档、跨客户紧急待办的 3px 左缘、错误文案与失败回执。
- **成功绿** (#047857，`--signal`)：仅成功/已完成——发送回执文字、订单已付状态（浅底 `--signal-tint` #e7f6ef）。白底对比度 ≥4.5:1。
- **告警橙** (#e8935c，`--accent`)：告警灯 amber 档（安全顾虑/复购到期，浅底 `--accent-weak` + 深字 `--accent-text` #9a6a1d）与物料页警告条（`--accent-line` 细边）。

### Neutral

- **纯白** (#ffffff，`--canvas`/`--card`)：页面底与卡片同色，卡靠边框+轻影浮起，不靠灰底衬托。
- **分区灰** (#f3f4f6，`--bg`)：卡内分区底、流式生成中的话术底、小按钮底、类型标签底。
- **墨** (#111827，`--text`)：主文字——结论、话术正文、行名。全页没有任何纯黑以外的第四种深色。
- **深灰** (#374151，`--ink-soft`)：二级文字——判断详情、依据事实、ghost 按钮文字。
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

- **Headline** (700, 20px, 1.35, -0.2px)：主轴结论一句话（「她在等人工，先接管」）。全页唯一的 20px，一屏最多一个。
- **Body** (500, 15px, 1.72)：话术正文——全页最大的可读正文，销售要逐字念给客户听的内容配最高的阅读优先级。
- **Title** (600, 15px/13px)：客户名（15px）、货源行名（13px）、菜单项名（13.5px）、tab（13px/500）。
- **Subhead** (400, 14px, 1.65)：判断详情、正文基准（body 元素 14px/1.5）、ghost 按钮文字。
- **Label** (600/500, 11-12px)：section label（11px/600，letter-spacing 1.2px）、meta（11-12px/400）、依据 chip、行程读数（11.5px tabular-nums）、时间线日期。10px 仅限「商品/券」类型角标（`--bg` 底灰字），9.5px 仅限档位 ★ 角标。

### Named Rules

**排印纪律 Rule.** 数字一律 `tabular-nums`（行程三数、价格、时间线日期）；层级靠字重与字号阶梯（20→15→14→13→11/12），不靠换字体、不靠颜色数量、不加装饰性排版。meta 主动退灰（#6b7280）退小（11-12px），把画面让给结论与话术。

## Layout

单列画布模型：`#root` max-width **480px** 居中，`min-height: 100dvh`（企微移动 webview 地址栏收展时 vh 跳变，dvh 跟随可视高度）。无栅格、无断点——窄栏里纵向流就是全部布局。

间距是双层的（token 服务旧路由，cockpit 页层有意识地收窄）：

- **主面板页层（.cx）**：左右页缝 **8px**（卡壳自带 12px 内缩，页层再收 12px 会让窄栏左右共吃 54px）、卡片间距 **14px**。
- **token 层（旧路由：登录/交接/物料）**：`--pad-x` 12px、`--gap` 10px、底部预留 32px。
- **卡壳内边距**：12px（身份条上 10px；「现在」卡 12px 12px 14px；递过去/推荐 12px 12px 6px；记录展开体 12px 14px）。
- **控件间距**：动作行 gap 8px、chip/徽章 gap 5-6px、读数行 gap 8px。

结构顺序即故事：双 Tab（跟进｜推荐）→ 别的客户一行提示 → 身份条 → 「现在」（贴对话入口 → 意图读数 → 结论 → 依据 chips → 主按钮+档位下拉）→ 「递过去」（话术内嵌面板 + 回执）→ 「记下了」（折叠一行，展开成时间线）。焦点时刻是递送：话术卡贴着结论，判断到递送一屏闭环。

## Elevation & Depth

**边框优先，轻影辅之。** 深度只用两种手段：1px #E5E7EB 边框勾出卡的轮廓，0 1px 3px rgba(17,24,39,.06) 的轻影提供一丝悬浮感。没有彩色阴影、没有大范围弥散影；唯一的重影留给浮层（档位下拉菜单），因为它是页面上唯一真正「离开纸面」的东西。

### Shadow Vocabulary

- **卡影**（`0 1px 3px rgba(17, 24, 39, 0.06)`，`--shadow-card`）：一切卡壳（身份条/现在/递过去/推荐/记录头与展开体）的标配，与 1px 边框成对出现。
- **浮层影**（`0 2px 6px rgba(0, 0, 0, 0.06), 0 14px 34px -8px rgba(0, 0, 0, 0.26)`）：档位下拉菜单专属，全页唯一的深阴影，标记浮层与纸面的分离。
- **行分隔**（`inset 0 1px 0 #E5E7EB`）：货源行之间的内阴影式分隔线，行间不画实体线、靠间距分组时省略。

### Named Rules

**边框优先 Rule.** 分层永远先加 1px 边框、再考虑轻影；重影只配浮层。卡不再用灰底衬托（旧版灰底白卡已废除），白 canvas 上白卡自己站住。

## Shapes

半径五档，卡与元素两级为主：

- **10px（卡，`--radius`）**：一切卡壳的圆角——身份条、现在、递过去、推荐、记录。
- **8px（元素，`--radius-sm`）**：按钮、输入框、内嵌面板、菜单、小按钮、行尾动作的统一圆角。
- **9px（唯一例外）**：话术「发出去」34px 高实心钮的专属圆角，比元素档略饱满。
- **4px（角标，tag 档）**：「商品/券」10px 类型角标的微圆角。
- **999px（pill）**：意向徽章、状态灯、依据 chip、档位 ★ 角标。

线条语言：描边一律 1px #E5E7EB；紧急待办用 3px 红色左缘（唯一的粗线条，标记「另一件事很急」）；psych 读数刻度条 22×3px 圆角 2px。图标一律 1.8-2.4 stroke 的内联 SVG 线性图标（13-14px），chevron 是唯一的展开/收起指示，open 态旋转 90°。

**热区外扩机制**：小按钮（文字动作/复制/不用/行尾动作等）用 `::after { position: absolute; inset: -6px }` 把可点范围四向外扩 6px，视觉尺寸不变——窄栏密排下缓解误触，密排间隙轻度重叠可接受。新小控件一律继承这条。

## Components

### 卡壳（Card Shell）

- **Shape:** 10px 圆角、1px #E5E7EB 边框、卡影、内边距 12px。
- **Background:** 纯白（`--card`）。卡内分区底用 `--bg`。
- **Shadow Strategy:** `--shadow-card` 轻影，见 Elevation。
- 内部结构：`cx-label`（11px/600 灰字 section label）→ 内容 → 动作行。

### 主按钮（Primary Action）

- **Shape:** 44px 高、8px 圆角、flex:1 通栏（主轴「应用/查看会话上下文」）。
- **Primary:** #2563EB 实底白字 15px/600；按压/桌面 hover 加深至 #1d4ed8；禁用 opacity 0.55。
- **纪律:** 实心蓝是稀缺资源——主轴主按钮与话术「发出去」之外不再造实心蓝；转人工态主操作独占一行、次操作（完成接待/忽略）退成文字，**一屏一个实心蓝**。

### 话术面板（Payload）

- **Shape:** 8px 圆角内嵌面板，浅蓝底 `--primary-weak`，padding 10px 12px 9px——产出物是页面上唯一「有实体」的东西，用色块而非左边框表达。
- **内容:** meta 行（「话术」10px 类型角标蓝变体 + 档位名 11px 灰字）+ 正文 15px/500/1.72 墨字。
- **生成态:** 底色退灰为 `--bg`，正文尾随 2×13px 蓝色光标（0.9s steps 闪烁）；生成完成后按钮组浮出。
- **动作:** 「发出去」实心蓝（34px/9px 圆角，按压缩放 0.97）+ 复制/换一版/不用三个文字按钮（12px 灰字，热区外扩）。

### 回执通道（Status Receipt）

发送/复制/失败统一走一条状态行（`cx-status`）：成功用成功绿 #047857、失败用标签红 #c93a3e——**同一通道、不同语义色**，成功回执如「已递出，请在企微客户端内确认」明确指向 P1 的人工确认环节。文案即回执，不弹 toast、不加图标。

### Tabs（双 Tab）

- **Shape:** 顶通栏 flex，gap 22px，底部 1px #E5E7EB 通栏线。
- **默认:** 13px/500 次灰 #6b7280。**选中:** 墨字 #111827 + 2px #2563EB 下划线（margin-bottom -1px 压在线上）——canon 的选中态是墨字+蓝线，**无填充、无胶囊、无背景**。

### Pill 徽章与状态灯（Badges & Lamp）

- **意向徽章:** 11px/600、2px 8px、999px 圆角，热度阶梯 CLOSING（amber 浅底深字）> HIGH（blue）> MEDIUM（--bg 底深灰字）> LOW/UNKNOWN（透明底次灰字）。
- **状态灯（cx-lamp）:** 999px pill + 5px 圆点，红档（#fdeeee 底/#c93a3e 字/#e5484d 点）=禁忌/转人工/投诉，amber 档=#e8935c 点 =安全顾虑/复购到期。只在有风险时出现，无风险不占位。
- **类型角标（cx-kind）:** 10px/600、4px 圆角、--bg 底灰字；话术角标蓝变体（`--primary-weak` 底 + #2563EB 字）。

### 依据 chips（Evidence Chips）

11px、2px 8px、999px 圆角白底细边 chip，一行横排溢出隐藏、右缘 12px 渐隐（mask-image）提示还有内容——不打省略号。taboo 依据换红浅底（边框透明）。点整行展开完整事实列表（8px 圆角白卡、12px 逐条、taboo 条目红字）。chip 是「可引用的事实」，不是装饰标签。

### 货源行（Source Row）

两行栅格（名称/价格/动作 + 理由）：`auto 1fr auto auto` 列、10px 类型角标、13px/600 行名、12px tabular 价格、行尾蓝色文字动作（「发卡/发券」12.5px/500，热区外扩）、11.5px 灰字理由跨满第二行。行间用 inset 1px 分隔线，理由行靠间距分组。搜索框是通栏透明输入（「搜别的商品」placeholder），focus 时顶边线变蓝。

### 小按钮 / 文字按钮（Mini & Text Buttons）

- **Mini:** 12px、7px 12px、8px 圆角、--bg 底深灰字（primary 变体实心蓝；plain 变体纯文字）；按压 scale 0.96 + 底色加深。
- **Text:** 12px 次灰、热区外扩、按压浮灰 rgba(0,0,0,.05)。次级动作一律退成文字，不造第二个方块。

### 档位下拉（Gear Menu）

216px 白卡浮层、8px 圆角、细边 + 浮层影、右对齐弹出。项结构：13.5px/600 名称（推荐档带 9.5px 实心蓝 ★ 角标）+ 11px 灰字 hint；选中项浅蓝底。这是页面上唯一的浮层，也是重影的唯一使用者。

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
