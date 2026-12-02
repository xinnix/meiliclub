---
name: 美丽俱乐部 meiliclub 小程序
description: 老友的梳妆台 —— 玫瑰豆沙 × 奶油米的会员复购终端设计系统
colors:
  rose-duisha: '#8e4553'
  rose-sakura: '#c4737e'
  rose-mist: '#d4848e'
  rose-ember: '#a35a67'
  cream: '#fbf7f4'
  paper: '#ffffff'
  ink: '#2b2226'
  ink-soft: '#9a8f92'
  body-soft: '#6d5c5e'
  hairline: 'rgba(43, 34, 38, 0.08)'
  sand: '#e3d8d2'
  blush: '#f0e4dc'
  gold-ochre: '#7a5318'
  gold: '#e8bf8a'
  success: '#22a06b'
  danger: '#e5484d'
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '72rpx'
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '36rpx'
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '32rpx'
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '26rpx'
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '22rpx'
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: '8rpx'
  md: '16rpx'
  lg: '24rpx'
  cta: '44rpx'
  pill: '999rpx'
spacing:
  xs: '8rpx'
  sm: '16rpx'
  md: '24rpx'
  lg: '32rpx'
  xl: '40rpx'
components:
  card:
    backgroundColor: '{colors.paper}'
    rounded: '{rounded.lg}'
    padding: '28rpx'
  button-primary:
    backgroundColor: '{colors.rose-sakura}'
    textColor: '#ffffff'
    rounded: '{rounded.cta}'
    height: '88rpx'
  button-primary-gradient:
    backgroundColor: 'linear-gradient(135deg, #8e4553 0%, #c4737e 100%)'
    textColor: '#ffffff'
    rounded: '{rounded.cta}'
    height: '88rpx'
  balance-card:
    backgroundColor: 'linear-gradient(135deg, #8e4553 0%, #c4737e 100%)'
    textColor: '#ffffff'
    rounded: '{rounded.lg}'
    padding: '40rpx 36rpx'
  fab-assistant:
    backgroundColor: 'linear-gradient(135deg, #c4737e, #8e4553)'
    rounded: '{rounded.pill}'
    size: '96rpx'
  tab-item-active:
    textColor: '{colors.rose-sakura}'
---

# Design System: 美丽俱乐部 meiliclub 小程序

## Overview

**Creative North Star: "老友的梳妆台"**

米色缇面梳妆台，玫瑰豆沙色的彩妆与信笺。每次打开都是熟客回来，不是顾客进店——这套系统的第一要务是让会员觉得「这里认识我」：今日为你、专属顾问、一如往常的欢迎语，都是老友关系在界面上的延伸。气质是**温润熟客**：私人、从容、不过度热情；玫瑰只做点缀不泛滥，文案克制，留白慷慨。

技术载体是 uni-app（Vue 3）编译的微信小程序（mp-weixin 为主，H5 兜底），全站自定义导航栏，页面底色统一奶油米（#fbf7f4），白色卡片浮于其上，靠发丝线分层而非阴影堆叠。玫瑰豆沙渐变（135°，深豆沙 → 樱粉）是全站唯一的「贵重材质」，只出现在主角身上：积分余额卡、主 CTA、meiliclub AI 悬浮球，以及有真实提醒时的「今日为你」卡（空态保持安静白卡）。组件触感**圆润可亲，克制有度**——圆角大、可点必缩，但每个页面的玫瑰用量有纪律。

**Key Characteristics:**

- 奶油米画布 + 白卡片 + 发丝线描边，几乎不见黑色阴影
- 玫瑰豆沙（#8e4553）× 樱粉（#c4737e）双色主轴，135° 渐变是唯一的渐变语言
- 全站暖墨色系（#2b2226），没有任何纯黑文字
- 自定义导航栏（半透明米色 sticky）+ 白底原生 tabBar（樱粉选中态）
- 按压即回应：可点元素缩放（0.95/0.98）或降透明度（0.6），200ms
- 小控件一律 88rpx 热区包 44rpx 视觉体
- meiliclub AI 悬浮球：滚动时缩进屏幕右缘，停止 1.2s 后弹出

## Colors

暖色单一世界：从画布到墨色全部带暖调（红/棕偏移），冷灰冷黑一律不进门。玫瑰家族是唯一的高饱和存在，且受到严格的用量纪律。

### Primary

- **玫瑰豆沙** (#8e4553)：品牌主色。积分余额卡渐变深端、meiliclub AI 悬浮球渐变深端、等级徽标、强调文字。一屏占比极少——它的贵重感来自稀缺。

### Secondary

- **樱粉** (#c4737e)：玫瑰豆沙的亮面。tabBar 选中态、主 CTA 实底色、渐变亮端、可点图标、未读徽标。比主色更常露面，但仍属点缀。
- **雾玫瑰** (#d4848e)：渐变过渡/辅助色，偶用于装饰渐变中段。
- **烬玫瑰** (#a35a67)：渐变深端备选（#8e4553 → #a35a67 变体），低频。

### Tertiary

- **金赭** (#7a5318) / **淡金** (#e8bf8a)：uno token 层声明的第三色（gold 家族），实际页面低频出现（#8a6d4f 散见于助手/客服页文字强调；原「今日为你」的淡金徽标 #f7e6b8 已并入玫瑰浅底家族）。新界面慎用：只有等级/荣誉语义才配金色。

### Neutral

- **奶油米** (#fbf7f4)：全局页面底色。所有页面 pages.json/definePage 显式声明，不许白底。
- **纸白** (#ffffff)：卡片、导航条内容层、tabBar 底。
- **暖墨** (#2b2226)：主文字。全部手写样式的规范墨色，温暖近黑（红棕偏移）。
- **正文灰** (#6d5c5e)：句子级辅助文字、meta 元信息（日期/阅读数）、进度提示、错误行文案、placeholder。uno token `on-surface-variant`，对白 6.3:1（AA 达标）。2026-11-04 转正——此前代码里散用但未登记。
- **暖灰** (#9a8f92，限用)：占位文案、tabBar 未选中态、≥24rpx 的非关键装饰文字（3.1:1，仅达 WCAG 大文本 3:1 线）。句子级小字禁用。
- **发丝线** (rgba(43, 34, 38, 0.08))：卡片描边、行分隔线（表单行用 0.07）。分层的头号手段。
- **沙杏** (#e3d8d2)：边框/分隔的第二梯队，偶用于图片占位与浅描边。
- **腮红雾** (#f0e4dc)：浅容器 tint（uno 层对应 secondary-container #f0dcd4 / surface-container #f2e9e4 一族），用于图标底、浅标签底。
- **成功绿** (#22a06b) / **警示红** (#e5484d)：状态语义专用，不作装饰。

### Named Rules

**暖墨 Rule.** 全站只有一种主墨色：暖墨 #2b2226。uno token 层声明的 on-surface #171c20 偏冷，是历史遗留的错位——新写的手写样式一律用暖墨；待收敛 token 层时向 #2b2226 对齐，而不是引入第三种黑。

**一成豆沙 Rule.** 玫瑰豆沙 + 樱粉合计不超过一屏视觉面积的一成，其余交给奶油米与纸白。渐变只属于主角（余额卡、主 CTA、悬浮球、有真实提醒时的今日为你），永不用于整页背景、次级卡片或空态占位。

## Typography

**Display Font:** 系统字体栈 `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`（实际渲染规范）
**Body Font:** 同上（全站单一栈）
**Label/Mono Font:** 无独立字体；iconfont 承担图标语义

**Character:** 不引入任何自定义字体——微信小程序字体加载成本高、收益低，系统栈在 iOS 上本就渲染苹方，与暖色世界天然契合。uno.config.ts 的 Plus Jakarta Sans **token 声明已于 2026-11-04 删除**（从未加载、从未生效、零引用的死代码）；全局系统栈由 App.vue 的 `page` + H5 `html, body` 统一声明（系统栈 Rule），页面级 font-family 声明一律冗余，别再写。

### Hierarchy

- **Display** (700, 72rpx, 1.1)：积分余额数字等唯一的超大数字场景。一页最多一个。
- **Headline** (600, 36rpx, 1.3)：页面主标题、余额卡标签上方的大字。
- **Title** (600, 32rpx, 1.4)：卡片标题、分区标题（section-title）。
- **Body** (400, 26–28rpx, 1.5)：正文、输入框文字（28rpx）、列表主文案。
- **Label** (400, 20–24rpx, 1.4)：纯装饰 pill 徽标（20rpx：分类/置顶/等级）与辅助说明、元信息（22–24rpx，配正文灰 #6d5c5e）、tabBar 文字、按钮内次要文案。

### Named Rules

**系统栈 Rule.** 不新增 @font-face、不引外部字体文件；层级靠字重（400/600/700）与字号（20–72rpx）表达，不靠换字体。

**可读性地板 Rule.** 会被人阅读的句子级文字（日期/阅读数/进度提示/服务文案/可点动作名）一律 **≥22rpx** 且颜色用正文灰 #6d5c5e 或更深（≥4.5:1）；20rpx 仅限纯装饰 pill 徽标；暖灰 #9a8f92 仅限占位文案、tabBar 未选中与 ≥24rpx 非关键文字；色板外灰阶（如 #b5a9ac，2.3:1）不进门。

## Layout

单列画布模型：全宽奶油米页面，左右 32rpx 页边距（uno `px-4`），白卡片纵向流。无栅格、无断点——750rpx 设计稿一贯彻到底，自适应交给 rpx。分区之间 40rpx（`pt-5`），卡片之间 24rpx（`gap-3`/`mt-3`），卡片内边距 28rpx。

导航三件套全站一致：

- **页顶 sticky 顶栏**（首页）：`sticky top-0 z-50`，半透明奶油米（rgba(251,247,244,0.95)），内容层 `px-4 py-3`， paddingTop 动态加 statusBarHeight。
- **子页导航**（AppNavBar）：同一半透明米底 sticky 条；logo（200×80rpx）+ 可选标题（26rpx 暖灰，前置 2rpx×36rpx 竖分隔线）；返回键是手绘 chevron（4rpx 边框旋转 45°），页面栈仅 1 层（分享直达/tab 页）时不显示。
- **底部 tabBar**：原生 tabBar（pages.config.ts），白底、暖灰未选中（#9a8f92）、樱粉选中（#c4737e）、白色边框线。

滚动容器规则：首页/商城/订单列表开启下拉刷新（enablePullDownRefresh）；页面底部预留 `pb-8` 及安全区；全局禁止横向滚动（App.vue `overflow-x: hidden`，width 用 100% 不用 100vw）。

## Elevation & Depth

**平铺为主，光为主角。** 深度不靠阴影堆叠：白卡片浮在奶油米上，靠 2rpx 发丝线描边（rgba(43,34,38,0.08)）与色温差分层。阴影是稀缺资源，只授给主角，且是**玫瑰色环境光**而非黑影——光晕颜色永远从玫瑰家族取（樱粉/豆沙的 rgba），绝不会灰黑。

### Shadow Vocabulary

- **玫瑰光晕**（`0 8rpx 32rpx rgba(196, 115, 126, 0.25)`）：主 CTA 按钮、余额卡的专属光。全站复用最广的阴影（7 处），值不变。
- **悬浮球光**（`0 6rpx 20rpx rgba(142, 69, 83, 0.3)`)：meiliclub AI 悬浮球专属，更聚焦更深。
- **微尘阴影**（`0 2rpx 8rpx rgba(0, 0, 0, 0.04)`）：商品卡等内容卡可选的极浅中性影，几乎不可见，只提供触感。

### Named Rules

**光为主角 Rule.** 玫瑰色光晕只配渐变主角（余额卡/主 CTA/悬浮球/有提醒的今日为你）。次级卡片、列表项、输入行永不带彩色阴影；需要层次时加发丝线或微尘阴影。

## Shapes

圆润、饱满、无锐角。半径五档：

- **24rpx（lg）**：一切卡片的默认圆角——会员卡、余额卡、商品卡、今日为你。
- **16rpx（md）**：卡片内嵌套块、小图卡、行卡、图标底与文字方块（「顾问」「咨询」服务图标）。
- **44rpx（cta）**：主按钮专属——88rpx 高的按钮配 44rpx 半径，是半个胶囊，比全胶囊更稳。
- **999rpx（pill）**：徽章、标签、等级徽标、未读数。
- **8rpx（sm）**：分类标签等极小元素。

线条语言：描边一律 2rpx 发丝线；表单行分隔 1rpx（rgba(43,34,38,0.07)）；导航竖分隔 2rpx×36rpx。唯一的「手绘感」是返回 chevron——4rpx 粗的 border-left/bottom 旋转 45° 拼成，与全站精细发丝线形成刻意的粗细对比。

## Components

### Navigation（AppNavBar）

半透明奶油米 sticky 条。左侧手绘 chevron 返回键（64rpx 热区，active 降透明度 0.6），logo 图 200×80rpx；带 title 时前置竖分隔线，标题 26rpx 暖灰 500 字重；右侧插槽。页面栈 1 层时藏返回键——分享直达的场景不允许出现死胡同按钮。

### Tab Bar

白底原生 tabBar，iconfont/静态图标。未选中暖灰 #9a8f92，选中樱粉 #c4737e。不做胶囊浮岛、不加阴影。

### 会员卡（首页 Member Card）

纸白 24rpx 圆角卡 + 发丝线描边，内边距 28rpx。结构：头像（aspectFill；无头像时腮红雾底 + 玫瑰描边 + 玫瑰「美」字占位，冷灰默认图不进门）+ 昵称（超 8 字截断）+ 等级徽标（pill）→「欢迎回来 · 一如往常」暖灰副文案 → 右侧积分入口（大数字 + 「积分商城 ›」）→ 等级成长进度条（track + 豆沙 fill + 「距下一等级还差 ¥N」）→ 底部专属服务双格（16rpx 圆角文字方块图标「顾问」「咨询」+ 双行文案 + 竖分隔线）。未登录态整体替换为「美丽俱乐部新朋友 + 立即登录 ›」引导。

### 积分余额卡（Balance Card）

玫瑰豆沙渐变（135° #8e4553 → #c4737e）整卡，白字，40/36rpx 内边距。左侧「我的积分」标签 + Display 级余额数字，右侧等级徽标 + 「积分明细 ›」。整卡可点进明细。这是玫瑰面积预算里最大的一块。

### 今日为你（TodayForYouCard）

可折叠服务动态卡，**双形态**：安静白卡（纸白底 + 发丝线描边 + 24rpx 圆角，暖墨标题、暖灰深文案）与贵重渐变态（135° 豆沙 → 樱粉 + 玫瑰光晕，白字、白 pill 徽标、白圆点）——**只有存在真实提醒才升级渐变**，空态/未登录一律白卡，收起态也永远回白卡（形态升级闸门 `hasReminders && !collapsed`）。头部「今日为你」标题 + 未读徽标（豆沙浅底 pill，渐变态白 pill，99+ 封顶）+ 收起开关（44rpx 视觉圆包在 88rpx 透明热区里，箭头随状态旋转、随形态换色）。未登录态只保留一行 What-will-be-here 引导文案（「登录后，meiliclub AI 会在这里为你跟进…」），**不带任何 CTA**——全首屏唯一登录入口是会员卡的「立即登录」实底主按钮（2026-11-04 首屏重构）。首页区块顺序：会员卡（身份锚点 + 唯一登录入口）在前，今日为你随后，精选内容第三。收起状态持久化（storage），用户关过就不再自动展开。

### meiliclub AI 悬浮助手（AssistantFab）

96rpx 玫瑰渐变圆（135° 樱粉 → 豆沙）+ 白描边 + 悬浮球光。fixed 右缘，z-index 999。签名交互：页面滚动或手势拖动时缩进屏幕右缘（半缩态），停止 1.2s 后弹出。它是品牌拟人化触点，全站唯一常驻的「角色」。

### Buttons

- **Shape:** 88rpx 高、44rpx 圆角的稳定胶囊（全宽条状）。
- **Primary:** 樱粉实底（#c4737e）或玫瑰渐变（135° 豆沙→樱粉），白字，玫瑰光晕。
- **Press:** 分级词汇，一律 `0.2s ease` 过渡（2026-11-04 收敛，废除无过渡的瞬时跳变与 0.7 中间档）：主按钮 `transform: scale(0.98)`；内容卡/入口块 `opacity: 0.85`；纯文字/轻量行 `opacity: 0.6`；收起开关按压为背景加深（0.06→0.12）；meiliclub AI 悬浮球特例「按下点亮」（0.85→1，即空闲半透明是常态）。禁用态 opacity 0.6。
- **Plain:** 纯文字按钮（「积分明细 ›」「登录解锁专属服务」），樱粉或暖墨文字，无底无框。

### Cards（商品卡/礼品卡/文章卡）

纸白底，16–24rpx 圆角，可选微尘阴影。商品/礼品卡：封顶图（aspectFill）+ 24rpx 信息区（p-3）+ 名称（Title 级）+ 价格行（樱粉强调）；售罄态置灰（soldout）。文章行卡：160rpx 方图左置 + 右侧标题/摘要/元信息（暖灰 Label 级）。文章置顶大卡：通栏封面 + 分类标签（pill）+ 「置顶」徽标。

### Form Rows（表单/设置行）

**无框输入**模式：白卡容器内一行一事务（`padding: 28rpx 32rpx`），行间 1rpx 发丝线分隔；左侧暖灰标签 + 右侧无边框输入（28rpx 暖墨文字，暖灰 placeholder）。输入框自己不带边框、不带底色——容器即输入框。这同样适用于设置列表（兑换记录入口等：「文字 + 手绘 chevron »」行）。

## Do's and Don'ts

### Do:

- **Do** 用 rpx 表达一切尺寸；新建页面底色显式声明 #fbf7f4（definePage/pages.json）
- **Do** 玫瑰渐变固定 135°（深→浅），只给余额卡/主 CTA/悬浮球/有提醒的今日为你四类主角
- **Do** 小控件用 88rpx 热区包 44rpx 视觉体（今日为你收起钮是范本）
- **Do** 可点元素必有按压反馈：主按钮 scale(0.98)、内容卡 opacity 0.85、纯文字/轻量行 opacity 0.6，一律 200ms ease 过渡
- **Do** 深链页（卡片/兑换链接直达）未登录时给登录引导兜底，别给死胡同
- **Do** 卡片描边用发丝线 rgba(43,34,38,0.08)，行分隔用 1rpx 0.07

### Don't:

- **Don't** 复活 #ff6b00 橙——它只在 theme.json 里残留，全站已弃用，别把它当成品牌色抄回来
- **Don't** 引入第三种墨色或冷黑（#000/#171c20）；手写样式一律暖墨 #2b2226
- **Don't** 用黑色重阴影表达层级；阴影只从玫瑰家族取色，只给主角
- **Don't** 引入自定义字体或引用 Plus Jakarta Sans（声明未加载的遗留）
- **Don't** 用 100vw（H5 滚动条溢出）或给 view 叠 w-full + px-\*（content-box 撑宽）
- **Don't** 依赖原生导航栏（全站 navigationStyle: custom，页面自带导航三件套）
- **Don't** 在 uno 里用属性化模式或 `[`/`]`/`/` 特殊字符类（小程序不支持，用自定义 SCSS 替代）
