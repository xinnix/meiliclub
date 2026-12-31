---
name: 罗丽芬美丽俱乐部 meiliclub 小程序
description: 记得你，才帮得上你 —— 品牌紫 × 青柠 × 玻璃拟态的会员服务中心设计系统
colors:
  bg: '#f6f5f8'
  paper: '#ffffff'
  ink: '#2a2a2e'
  ink-2: '#5c5c64'
  mute: '#8a8a92'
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
  success: '#22a06b'
  danger: '#e5484d'
typography:
  display:
    fontFamily: "Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif"
    fontSize: '72rpx'
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: "Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif"
    fontSize: '36rpx'
    fontWeight: 700
    lineHeight: 1.3
  title:
    fontFamily: "Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif"
    fontSize: '32rpx'
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '26rpx'
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: '24rpx'
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: '8rpx'
  md: '16rpx'
  lg: '24rpx'
  xl: '40rpx'
  pill: '999rpx'
spacing:
  xs: '8rpx'
  sm: '16rpx'
  md: '24rpx'
  lg: '32rpx'
  xl: '40rpx'
components:
  glass-card:
    backgroundColor: 'rgba(255, 255, 255, 0.92)'
    border: '1rpx solid rgba(210, 194, 232, 0.45)'
    rounded: '{rounded.xl}'
    shadow: '0 16rpx 40rpx rgba(79, 61, 120, 0.07)'
  button-primary:
    backgroundColor: '{colors.cta}'
    textColor: '#ffffff'
    rounded: '{rounded.pill}'
    height: '92rpx'
  member-card:
    backgroundColor: 'linear-gradient(180deg, #f7f4f8, #efebf3)'
    border: '1rpx solid rgba(210, 194, 232, 0.55)'
    rounded: '{rounded.xl}'
  posted-card:
    backgroundColor: 'linear-gradient(180deg, #f2f4e0, #e8edc8)'
    border: '1rpx solid rgba(163, 178, 82, 0.5)'
    rounded: '{rounded.xl}'
  desk-card:
    backgroundColor: 'linear-gradient(180deg, #f4f0f9, #efe8f7)'
    border: '1rpx solid rgba(210, 194, 232, 0.6)'
    rounded: '{rounded.xl}'
  fab-assistant:
    backgroundColor: 'linear-gradient(135deg, #8b64c4, #6e47b0)'
    rounded: '{rounded.pill}'
    size: '96rpx'
  tab-item-active:
    textColor: '{colors.purple}'
---

# Design System: 罗丽芬美丽俱乐部 meiliclub 小程序

## Overview

**Creative North Star: "记得你，才帮得上你"**

一个 AI 原生的会员服务中心：服务做在顾客开口之前——今日为你、专属顾问、Remo 问候语，都是「认得你」在界面上的延伸。气质是**安静专业的美容顾问**：冷灰紫画布上的衬线标题与玻璃卡，品牌紫负责「AI/服务/品牌」语义，青柠负责「积分/收益/权益」语义；文案克制，留白慷慨。

技术载体是 uni-app（Vue 3）编译的微信小程序（mp-weixin 为主，H5 兜底），全站自定义导航栏，页面底色统一冷灰紫（#f6f5f8），玻璃拟态白卡浮于其上（白 92% + lilac 细描边 + 紫灰环境光阴影）。衬线字体（Georgia → Noto Serif SC 系统回退栈）承担品牌 wordmark、区块标题、价格与积分大数字；正文仍是系统栈。组件触感**圆润克制**——圆角大（卡片 40rpx）、可点必缩、黑 pill CTA 一屏一个。

**Key Characteristics:**

- 冷灰紫画布 + 玻璃卡（lilac 细边 + 紫灰光晕）+ 发丝线分层
- 品牌紫（#6e47b0）× 青柠（#b7c85a）双色语义轴：紫 = AI/服务/品牌，柠 = 积分/收益/权益
- 衬线标题与大数字（serif-display 工具类），正文/控件仍是系统栈
- 黑 pill CTA（#1c1c22）是唯一的「贵重实底」：品牌带扫码、服务台深聊、各页主按钮
- 自定义导航栏（半透明冷灰紫 sticky）+ 白底原生 tabBar（品牌紫选中态）
- 按压即回应：可点元素缩放（0.97/0.98）或降透明度（0.6/0.85），200ms
- 小控件一律 88rpx 热区包 44rpx 视觉体

## Colors

冷灰紫单一世界：画布、墨色全部带紫灰偏移，暖棕暖橙一律不进门。紫色家族是唯一的高饱和存在，青柠只做收益语义点缀，二者皆有用量纪律。

### Primary

- **品牌紫** (#6e47b0)：品牌主色。积分环、AI 图标渐变深端、等级徽标文字、强调文字、tabBar 选中态。一屏占比极少——贵重感来自稀缺。

### Secondary

- **青柠** (#b7c85a)：收益语义色。提醒未读点、扫码验真卡（lime-soft 底）、积分到账卡、成功/到账类 pill。深端 **#6b7a2a** / 墨端 **#4d5817** 用于柠底上的文字。
- **浅紫** (#8b64c4)：品牌紫的亮面，AI 渐变亮端。**紫雾** (#a78ad0) 为过渡辅助。

### Tertiary

- **lilac** (#efe8f7)：AI/服务语义底。服务台卡、测肤卡、问候块、等级 pill、分类标签的底色；描边用 **lilac-line** (#d2c2e8)。

### Neutral

- **冷灰紫** (#f6f5f8)：全局页面底色。所有页面 pages.json/definePage 显式声明，不许白底。
- **纸白** (#ffffff)：玻璃卡芯、导航内容层、tabBar 底。
- **墨** (#2a2a2e)：主文字，紫灰近黑。
- **次文字** (#5c5c64)：句子级辅助、meta、时间、地址、规则、表单 label、进度提示（uno token `on-surface-variant`）。
- **弱灰** (#8a8a92)：占位文案、tabBar 未选中态、≥24rpx 非关键装饰文字（如列表到底线、浅色附加说明），不承担句子级信息。
- **发丝线** (#e6e6ec)：行分隔线、中性描边（uno `outline-variant`）。
- **CTA 黑** (#1c1c22)：主按钮实底、品牌带扫码 CTA、聊天气泡用户端。
- **成功绿** (#22a06b) / **警示红** (#e5484d)：状态语义专用，不作装饰。

### Named Rules

**单一墨色 Rule.** 全站只有一种主墨色：#2a2a2e。不引入纯黑 #000 作文字（CTA 黑 #1c1c22 只作实底与气泡，不作文字色）。

**双色语义 Rule.** 紫与柠各管一件事：紫 = AI/服务/品牌（服务台、测肤、等级、推荐理由），柠 = 积分/收益/权益（验真卡、到账卡、未读点）。不交叉：不给服务台用柠底，不给积分环用柠环（环是等级成长语义，属紫）。

**一成紫 Rule.** 品牌紫 + 青柠合计不超过一屏视觉面积的一成，其余交给冷灰紫与玻璃白。渐变只属于主角（AI 图标、悬浮球、icon 底），永不用于整页背景或次级卡片。

## Typography

**Display Font:** 衬线回退栈 `Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif`（`.serif-display` 工具类，App.vue 全局声明）
**Body Font:** 系统栈 `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`

**Character:** 不加载网络字体——微信小程序字体加载成本高，衬线用系统回退栈表达（iOS 落 Songti SC，H5/Android 落 Georgia 或系统宋体）。衬线只承担**标题与数字**：品牌 slogan、区块标题、积分/价格大数字、印章「正品保障」、服务台问候。正文、控件、输入框一律系统栈。

### Hierarchy

- **Display** (700, 72–96rpx, 1.1)：积分到账大数字。一页最多一个。
- **Headline** (700, 40–44rpx, 1.3)：品牌 slogan、页面主标题（衬线）。
- **Title** (700, 30–36rpx, 1.4)：区块标题（衬线）、卡片标题（可用系统栈 600）。
- **Body** (400, 26–28rpx, 1.5)：正文、输入框文字、列表主文案。
- **Label** (400, 24rpx, 1.5)：辅助说明、元信息、时间、地址、规则、提示、表单 label、有效期、评论、法务、版本号、AI 声明、tabBar 文字；颜色用次文字 #5c5c64 或更深。
- **Pill** (500–700, 22rpx)：胶囊徽标、角标、状态标签、纯装饰对勾符号；容器 padding / min-height 随字号同步放大（+2~4rpx），保持不拥挤。

### Named Rules

**系统栈 Rule.** 不新增 @font-face、不引外部字体文件；衬线层级用 `.serif-display`（或同值 font-family），层级靠字重与字号表达。

**可读性地板 Rule.** 句子级文字（说明、时间、地址、规则、提示、表单 label、测肤口径、有效期、评论、法务、版本号、AI 声明等）一律 **≥24rpx**，颜色用次文字 #5c5c64 或更深，行高约 1.5；pill / 角标 / 状态标签 **≥22rpx**，容器 padding / min-height 同步放大保持不拥挤；**全站禁止 <22rpx**（18–21rpx 清零，23rpx 收口到 24rpx）；主体字阶（正文 26/28rpx、标题 30–36rpx、大数字 72–96rpx）与 ≥24rpx 字号默认不动，层级靠颜色（ink / ink-2）、字重与间距表达，不靠缩字号。弱灰 #8a8a92 仅限占位、tabBar 未选中态与 ≥24rpx 非关键装饰文字。由 `src/config/typography-floor.spec.ts` 静态守护。

## Layout

单列画布模型：全宽冷灰紫页面，左右 32rpx 页边距，玻璃卡纵向流。分区之间 40rpx，卡片之间 24rpx，卡片内边距 28rpx。

导航三件套全站一致：

- **页顶 sticky 顶栏**（首页）：`sticky top-0 z-50`，半透明冷灰紫（rgba(246,245,248,0.95)），内容层 `px-4 py-3`，paddingTop 动态加 statusBarHeight。
- **品牌带**（首页顶栏之下）：衬线 slogan「记得你，才帮得上你」+ 灰 sub + 右侧黑 pill「扫码领积分」CTA。
- **子页导航**（AppNavBar）：同底 sticky 条；logo + 可选标题；手绘 chevron 返回键。
- **底部 tabBar**：原生 tabBar（pages.config.ts），白底、弱灰未选中（#8a8a92）、品牌紫选中（#6e47b0）。

## Elevation & Depth

**玻璃拟态为主，光为配角。** 深度靠「玻璃卡」材质：白 92% 底 + lilac 细描边（rgba(210,194,232,0.45)）+ 紫灰环境光（0 16rpx 40rpx rgba(79,61,120,0.07)）。不堆黑影。

### Shadow Vocabulary

- **玻璃光**（`0 12–16rpx 32–40rpx rgba(79, 61, 120, 0.05–0.08)`）：玻璃卡的默认环境光，强度按卡面层级微调。
- **紫晕**（`0 4rpx 14rpx rgba(110, 71, 176, 0.22–0.28)`）：AI 图标底、悬浮球的专属光。
- **微尘阴影**（`0 2rpx 8rpx rgba(0, 0, 0, 0.04)`）：可选的极浅中性影，几乎不可见。

### Named Rules

**玻璃分层 Rule.** 玻璃卡（.glass-card）是内容卡默认材质；lilac 语义卡（服务台/测肤）用 lilac 渐变底替代玻璃白；柠语义卡（验真/到账）用 lime-soft 渐变底。三者描边同族（对应色 45–65% 透明度）。

## Shapes

圆润、饱满、无锐角。半径五档：

- **40rpx（xl）**：一切主卡的默认圆角——会员卡、验真卡、服务台卡、菜单卡。
- **24rpx（lg）**：次级卡、问候块、错误行。
- **16rpx（md）**：卡内嵌套块、图标底。
- **999rpx（pill）**：按钮、徽章、标签、积分环芯。
- **8rpx（sm）**：分类标签等极小元素。

线条语言：玻璃卡描边 1rpx lilac 系；行分隔 1–2rpx 发丝线；手绘 chevron（4rpx border 旋转 45°）与验真印章（lilac 底 + 紫双环 + CSS 对勾）是仅有的手作感元素。

## Components

### 会员卡（首页 Member Card）

mcard 渐变（180° #f7f4f8 → #efebf3）+ lilac 细边 + 玻璃光，40rpx 圆角。结构：头像（无头像时 lilac 底 + 紫描边 + 紫「美」字占位）+ 昵称 + 等级 pill（lilac 底紫字）→ 右侧**积分环**（conic-gradient 紫/浅紫，环比例=等级成长进度；白芯 serif 积分数字，5 位以上缩号 24rpx）+「积分商城 ›」→ 成长值行（本期紫字 + 累计 + 重置日）→ 等级进度条（紫渐变 fill）。未登录态显示「立即登录」黑 pill。

### 服务台卡（AiServiceDeskCard）

lilac 渐变底（180° #f4f0f9 → #efe8f7）+ lilac 边，40rpx 圆角。头部：AI 轨道球（紫渐变 + 白轨道环）+ 衬线标题「meiliclub 服务台」+ 副题。展开态：白底衬线问候块 → 建议 chips（白底 lilac-line 描边胶囊）→ 提醒行（lime 未读点 + lilac tag 紫字）→ 黑 pill「问问 meiliclub AI」→ 人工双格（紫 icon 底）。收起态持久化（storage）。

### 验真卡 + 到账卡（scan/verify）

验真卡：玻璃卡 + **正品印章**（96rpx lilac 底圆 + 3rpx 紫环 + 外圈紫 12% 光环 + CSS 对勾）+ 衬线「正品保障」+ meta 行（可领积分柠墨强调）。到账卡（posted）：lime-soft 渐变底 + 96rpx serif 柠墨「+N」+ 黑 pill「查看我的积分」+ 紫色测肤引导链接。

### Buttons

- **Primary（黑 pill）**：#1c1c22 实底，92rpx 高 999rpx 圆角，白字 letter-spacing 2rpx。全站唯一主按钮语言。
- **Press:** 主按钮 scale(0.98)；内容卡 opacity 0.85；纯文字行 opacity 0.6；一律 200ms ease。禁用态 opacity 0.4。
- **Plain:** 紫色文字链接（「查看批次检测报告」「测肤引导」）。

### meiliclub AI 悬浮助手（AssistantFab）

96rpx 紫渐变圆（135° #8b64c4 → #6e47b0）+ 紫晕。fixed 右缘，滚动缩进右缘半缩态，停止 1.2s 后弹出。

### Cards（商品卡/文章卡）

玻璃白卡（1rpx lilac 边），封面 aspectFill + 信息区；价格 serif 墨色、划线原价 #b6b2bc；推荐理由行品牌紫（◦ 前缀）。分类标签 lilac 底紫字。

## Do's and Don'ts

### Do:

- **Do** 用 rpx 表达一切尺寸；新建页面底色显式声明 #f6f5f8（definePage/pages.config）
- **Do** 新样式引用 token：SCSS 用 `src/uni.scss` 的 `$mc-*`，类名用 uno theme（`text-primary`/`bg-secondary-container` 等语义名），或 App.vue 的 `--mc-*` CSS 变量
- **Do** 衬线只给标题与数字（.serif-display），正文保持系统栈
- **Do** 小控件用 88rpx 热区包 44rpx 视觉体
- **Do** 可点元素必有按压反馈（200ms ease）
- **Do** 玻璃卡用 .glass-card 工具类起步，再按语义换 lilac/lime 底
- **Do** 句子级辅助文字用 ≥24rpx + `$mc-ink-2`，胶囊徽标用 ≥22rpx 并同步放大容器 padding / min-height

### Don't:

- **Don't** 复活玫瑰豆沙系（#8e4553/#c4737e）与暖棕金棕系（#b8865f/#3d2e23）——2026-12-07 全站换装为品牌紫系，旧色残留视为 bug
- **Don't** 引入第三种墨色或纯黑文字；墨色只有 #2a2a2e
- **Don't** 用黑色重阴影表达层级；阴影从紫灰家族取色
- **Don't** 给服务台/测肤用青柠、给积分/到账用紫——遵守双色语义 Rule
- **Don't** 引入自定义网络字体
- **Don't** 用 <22rpx 字号（含 18–21rpx）或让弱灰 #8a8a92 承压句子级信息
- **Don't** 用 100vw（H5 滚动条溢出）
- **Don't** 依赖原生导航栏（全站 navigationStyle: custom）
- **Don't** 在 uno 里用属性化模式或 `[`/`]`/`/` 特殊字符类（小程序不支持）
