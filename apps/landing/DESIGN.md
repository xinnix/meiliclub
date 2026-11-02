---
name: 如故 Remo Landing
description: AI 原生私域商家工具的官网设计体系——「记忆的轨道」
colors:
  canvas: '#FFFFFF'
  canvas-deep: '#F5F5F7'
  canvas-border: 'rgba(0, 0, 0, 0.08)'
  ink: '#1D1D1F'
  ink-soft: '#424245'
  ink-muted: '#86868B'
  accent: '#0071E3'
  accent-light: '#0077ED'
  accent-tint: '#EAF3FF'
  signal: '#059669'
  signal-soft: '#E7F6EF'
  logo-gradient-from: '#45A6FF'
  logo-gradient-to: '#0064D2'
typography:
  display:
    fontFamily: "system-ui, -apple-system, 'SF Pro Text', 'PingFang SC', 'MiSans', 'HarmonyOS Sans SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif"
    fontSize: '3.5rem'
    fontWeight: 600
    lineHeight: 1.25
  headline:
    fontFamily: "system-ui, -apple-system, 'SF Pro Text', 'PingFang SC', 'MiSans', 'HarmonyOS Sans SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif"
    fontSize: '3rem'
    fontWeight: 600
    lineHeight: 1.25
  title:
    fontFamily: "system-ui, -apple-system, 'SF Pro Text', 'PingFang SC', 'MiSans', 'HarmonyOS Sans SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif"
    fontSize: '1.35rem'
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "system-ui, -apple-system, 'SF Pro Text', 'PingFang SC', 'MiSans', 'HarmonyOS Sans SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif"
    fontSize: '1.0625rem'
    fontWeight: 400
    lineHeight: 1.85
  label:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: '0.75rem'
    fontWeight: 500
    letterSpacing: '0.1em'
rounded:
  pill: '9999px'
  card: '16px'
  input: '12px'
spacing:
  gutter: '24px'
  gutter-lg: '48px'
  section: '96px'
  section-lg: '112px'
components:
  button-primary:
    backgroundColor: '{colors.accent}'
    textColor: '{colors.canvas}'
    typography:
      fontSize: '0.875rem'
      fontWeight: 500
    rounded: '{rounded.pill}'
    padding: '10px 20px'
  button-primary-hover:
    backgroundColor: '{colors.accent-light}'
  button-secondary:
    backgroundColor: '{colors.accent-tint}'
    textColor: '{colors.accent}'
    typography:
      fontSize: '0.875rem'
      fontWeight: 500
    rounded: '{rounded.pill}'
    padding: '10px 20px'
  card:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.ink}'
    rounded: '{rounded.card}'
  eyebrow-label:
    textColor: '{colors.accent}'
    typography:
      fontSize: '0.75rem'
      fontWeight: 500
      letterSpacing: '0.1em'
---

# Design System: 如故 Remo Landing

## Overview

**Creative North Star: "记忆的轨道"**

整个体系是一圈围绕用户运转的轨道：品牌标是「环 + 点」（环 = 长期记忆的循环，点 = 环上的用户），首屏把它放大成三圈缓慢运行的品牌轨道系统，光点沿轨道运行、内环偏心呼应 logo。视觉语言从这条隐喻出发：**系统在安静地运转、记得，而不是在喧哗地推销。**

基底是苹果式浅色（纯白画布、#F5F5F7 分段底、近黑墨色三阶灰），唯一的强调色「唤起蓝」以稀有单声部出现——它的每次亮相都意味着「系统记得你」：一个链接、一个选中态、一段高亮、轨道上的一粒光。深度不靠彩色堆叠：层次来自留白、发丝线、极低透明度的中性影，以及首屏缓慢漂移的氛围光。中文排版被当作一等公民对待：避头尾、系统字体栈零 FOUT、正文 1.85 倍行高的阅读节奏。

动效全是轨道语汇：滚动渐入是浮起（18px 上浮 + 70ms 步进交错），轨道是极慢的匀速旋转（34s–96s），氛围光是 18s–26s 的呼吸漂移。一切动效在 `prefers-reduced-motion` 下全局降级为静止。

**Key Characteristics:**

- 浅色苹果系基底 + 单声部唤起蓝，无第二强调色
- pill（全圆角）是一切交互元素的默认形状
- 深度 = 留白 + 发丝线 + 低透明中性影，不用彩色阴影
- 轨道 / 光点 / 偏心环是唯一的品牌图形语汇
- 系统字体栈，零外部字体加载
- 中文排版细节（避头尾、严格断行）与 44px 触达底线

## Colors

单强调色的浅色体系：灰阶承担全部结构，蓝只做「唤起」，绿只做「正向确认」。

### Primary

- **唤起蓝** (#0071E3，hover 亮态 #0077ED，浅底 #EAF3FF): 链接、关键 CTA、选中态、列表 marker、引用边框、轨道光点及其辉光。语义是「记忆被唤起的瞬间」——每次出现都应指向「系统记得」的机制，不用于装饰性铺色。

### Tertiary

- **正向绿** (#059669，浅底 #E7F6EF): 唯一功能色，两个语义：「省钱/达标/已生效」的正向确认结果（ROI 结论、边界承诺），与「人工介入的时机」——AI 把决定权交还人的边界标记。不做装饰。

### Neutral

- **画布白** (#FFFFFF): 页面基底与卡片底。
- **分段灰** (#F5F5F7): 区段交替底色、行内代码底。
- **墨黑** (#1D1D1F): 标题与正文主色；也是稀有「重音卡」的深色底（每屏最多一块，承载该屏最重要的内容）。
- **正文灰** (#424245): 长文正文、导航链接。
- **辅助灰** (#86868B): 辅助行、注脚、caption；禁止大面积低对比使用。
- **发丝线** (rgba(0, 0, 0, 0.08)): 全站唯一描边色：卡片描边、分隔线、sticky 头底线。

### Named Rules

**单声部规则。** 唤起蓝在一屏内的覆盖 ≤10%：一两个词、一枚按钮、几粒光点。它的稀有就是它的说服力——多了就成了促销页。

**墨黑重音规则。** bg-ink 深色卡是版面里的重音节，不是底色：每屏最多一块，只装该屏最重要的那一句话或那一张卡（白字 + card 阴影）。

**辉光只属于轨道光点。** 彩色阴影（rgba(0,113,227,·) 辉光）只允许出现在首屏轨道系统的光点上，它是「光」的语义；任何按钮、卡片、图片不得借用。

## Typography

**Display Font:** 系统无衬线栈（system-ui → SF Pro Text → PingFang SC → MiSans → HarmonyOS Sans SC → Microsoft YaHei）——不加载任何外部字体（中国网络环境不可达），零 FOUT。
**Body Font:** 同上（全站单一字体族，无衬线对撞由 mono 承担）。
**Label/Mono Font:** ui-monospace 栈（SF Mono → Menlo → Consolas）。

**Character:** 人文的中文字面 × 机器的等宽编号——同一页面里「被记得的温度」与「可复算的精密」并存。

### Hierarchy

- **Display** (600, 3.5rem/56px, 1.25): Hero 主张。允许手动换行制造对仗（「理解在前，/交易在后。」），强调词可着唤起蓝。
- **Headline** (600, 3rem/48px, 1.25): Section 主标题，浅色段深色字、深色段反白。
- **Title** (600, 1.35rem, 1.4): 卡片标题、文章 h2。
- **Body** (400, 1.0625rem/17px, 1.85): 长文正文（行高 1.85 是阅读呼吸的基准）；UI 短文案 1rem/1.625。中文正文不做两端对齐。
- **Label** (mono 500, 0.75rem, +0.1em, uppercase): Section 眉题编号（如「06 / 衡量与边界」）。数字与斜杠是 mono，是全站的「机器语汇」标记。

### Named Rules

**机器语汇归 mono 规则。** 编号、公式、状态码、参数名一律等宽字体；它们与人文正文并置时形成质感对撞——这是「可复算」承诺的排印表达。

## Layout

单列叙事 + 双栏分叉的响应式模型：移动端全部单列堆叠，lg (1024px) 起多数 Section 变 12 栏网格（文案 6 栏 + 展示 6 栏）。容器统一 `max-w-7xl` (1280px)，左右留白 `px-6` → `lg:px-12`。Section 垂直节奏以 `py-24` (96px) 为基准，收尾 CTA 用 `py-28` (112px)。锚点目标预留 `scroll-margin-top: 6rem` 给 sticky 头；移动端交互元素触达不低于 44px。

## Elevation & Depth

深度主要靠**留白与发丝线**表达，阴影是克制的辅助：全部为低透明度纯中性影，层次靠模糊半径不靠颜色与不透明度。sticky 头部用毛玻璃（`bg-canvas/90 + backdrop-blur-md`）建立与内容的第一层分离；首屏深度另有氛围光漂移（accent 10% 大模糊圆）参与，但不构成通用语言。

### Shadow Vocabulary

- **card** (`0 1px 2px rgba(0,0,0,0.04), 0 8px 24px -8px rgba(0,0,0,0.08)`): 默认卡片、深色重音卡。
- **card-lg** (`0 2px 4px rgba(0,0,0,0.04), 0 24px 48px -12px rgba(0,0,0,0.12)`): 悬浮浮现的卡片、图上悬浮的 CTA。
- **轨道辉光** (`0 0 10px 2px ~ 0 0 16px 4px rgba(0,113,227,0.35~0.45)`): 仅限首屏轨道光点（见辉光规则）。

### Named Rules

**阴影不染色规则。** 通用阴影只允许 `rgba(0, 0, 0, ·)`；深度关系永远不通过彩色投影表达。

## Shapes

**pill 是体系的第一形状**（rounded-full 全站 51 处）：按钮、chip、滑杆钮、标签、状态点一律全圆角。容器级圆角次之：卡片 16px (rounded-2xl)、行内代码/小输入 12px (rounded-xl)、引用块右圆角 12px（左直角接 3px 蓝色边）。品牌标自身是 22/96 圆角方（近超椭圆的圆角方），首屏轨道环直接引用其「环 + 偏心点」几何。质感层：`bg-grain` 极淡中性点阵（1px 点 / 24px 网格）用于大面积纯白底，给「干净」一点精密的颗粒。

## Components

### Buttons

- **Shape:** 全圆角 pill (9999px)；触达 ≥44px。
- **Primary:** 唤起蓝底白字 (#0071E3 / #FFFFFF)，`10px 20px` 起步，hover 亮至 #0077ED；深色媒体上悬浮的主 CTA 用 card-lg 阴影渐显。
- **Secondary:** 浅蓝底蓝字（#EAF3FF / #0071E3），同尺寸同圆角——次级动作不描边、不降饱和为灰。
- **Ghost/文字链:** 仅在导航与正文内出现，唤起蓝文字 + 下划线（offset 3px）。

### Chips

- **Style:** 浅蓝底蓝字 (#EAF3FF / #0071E3)，`px-3 py-1 text-xs` 小尺寸 pill，500 字重。
- **State:** 纯展示标签，无选中态；行业/场景归类用它。

### Cards / Containers

- **Corner Style:** 16px (rounded-2xl)。
- **Background:** 画布白；重音卡用墨黑 #1D1D1F + 白字（每屏最多一块）。
- **Shadow Strategy:** card 为默认；悬浮/图上元素用 card-lg。
- **Border:** `1px rgba(0,0,0,0.08)` 发丝线；深色卡不带描边。
- **Internal Padding:** `p-8` (32px) 基准，移动端 `p-6`。

### Inputs / Fields

- **Style:** 滑杆是签名输入件——原生 range 零依赖：3px 细轨 (rgba(0,0,0,0.12)) + 22px 白边蓝钮（3px 白描边 + card 阴影）；focus-visible 用 2px 唤起蓝外扩 4px 的 outline。
- **文本输入:** 12px 圆角、发丝线描边、白底（当前页面表单极少，以 ROI 滑杆为主）。

### Navigation

- sticky 顶栏：`bg-canvas/90 + backdrop-blur-md` 毛玻璃 + 底部发丝线；左 logo（品牌标 28px + 「如故 ·memory，再次记起」），右文字链（正文灰，hover 转 ink）+ pill 主 CTA。移动端收进抽屉。

### Signature: 轨道系统（Orbit System）

首屏右半的 880px 环形装置：三圈发丝圆环（accent 5%–11% 透明度），光点沿轨道运行（34s / 52s 正向、96s 反向），内环偏心（向右上偏移）呼应 logo 的点；环心偏上是产品视觉锚。它是全站唯一的品牌图形装置——新页面需要图形叙事时，从轨道语汇派生，不引入新的图形家族。

### Signature: 引用块（Blockquote）

文章正文的记忆锚点：3px 唤起蓝左边框 + #EAF3FF 底 + 右侧 12px 圆角，500 字重。列表 marker 同为唤起蓝——长文里的每一处引导视线，都用同一种蓝。

## Do's and Don'ts

### Do:

- **Do** 用 pill (9999px) 承载一切交互元素——按钮、chip、标签、滑杆钮。
- **Do** 让唤起蓝每次出现都指向「系统记得」的机制：链接、选中、关键强调、轨道光点。
- **Do** 保持中文排版纪律：`line-break: strict` 避头尾、正文行高 1.85、交互触达 ≥44px。
- **Do** 为所有动效提供 `prefers-reduced-motion` 降级（全局已有，新增动画自动继承）。
- **Do** 用墨黑重音卡 (#1D1D1F) 承载每屏唯一的最重要内容。
- **Do** 让编号、公式、状态码、参数名走 mono——「可复算」的排印证据。

### Don't:

- **Don't** 渐变文字或 bg-clip-text 大标题（渐变只存在于品牌标的对角渐变里）。
- **Don't** 给按钮/卡片/图片加彩色阴影——辉光只属于轨道光点。
- **Don't** 引入外部字体文件——系统栈零 FOUT 是硬约束（中国网络环境）。
- **Don't** 让多个强调色同屏竞争——唤起蓝之外没有第二强调色（正向绿只在确认结果与「人工介入」边界标记中出现）。
- **Don't** 大面积使用辅助灰 #86868B 做正文——它是注脚色。
- **Don't** 在视觉层暗示「客户实测 / 平均提升 X%」——数字只能是可复算的机制估算（PRODUCT.md 红线）。
