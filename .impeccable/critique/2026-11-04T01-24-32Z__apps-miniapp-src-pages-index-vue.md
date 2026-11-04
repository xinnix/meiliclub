---
target: 小程序首页 pages/index（apps/miniapp/src/pages/index.vue）复评
total_score: 27
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 2
target_identity: 'file:/Users/xinnix/code/weSale/apps/miniapp/src/pages/index.vue'
target_fingerprint: 'sha256:b37aa3a7827931daf4b5a3ad9c14d454811a40057f73bc9f4ae9bbbc3812af54'
target_path: /Users/xinnix/code/weSale/apps/miniapp/src/pages/index.vue
timestamp: 2026-11-04T01-24-32Z
slug: apps-miniapp-src-pages-index-vue
closed: true
---

# 「如故 Remo」小程序首页 Critique(复评)

- Method: dual-agent（A: 设计评审 agent · B: 检测器+浏览器证据 agent，隔离运行）
- Target: apps/miniapp/src/pages/index.vue（H5 dev server localhost:5174 实测，390×844，游客态+登录态双轮）
- Design Health Score: **27/40（Acceptable，20–27 带顶缘）**
- Trend: 21 → 27(+6)。上次三项 P1（AI Remo 缺席、H5 字体漏控、空态渐变占位）与两项 P2（sticky 失效、零错误恢复）全部确认修复。

## Design Specificity Verdict

落地度约八成，身份层特异、内容层仍是通用件。为产品而作的证据扎实：「如」字形头像占位、wx\_ 前缀过滤、等级成长进度条、「一如故往」、hasReminders && !collapsed 渐变升级闸门（把「一成豆沙 Rule」写成代码而非口号）、悬浮球滚动缩回。但下半屏（精选内容、为你推荐货架）是通用模板形状，无如故签名；代码里长出两个 DESIGN.md 未登记灰阶（#b5a9ac/#6d5c5e），纪律边缘松动。

确定性扫描：CLI 源码扫描 exit 0（.vue 仅 regex 引擎，元素规则未运行属 undercount）；浏览器 overlay 游客态 33 条、登录态 39 条，0 error。真实问题：off-token 灰 #b5a9ac（2.3:1）、AI Remo 标签 9.36px（AssistantFab.vue:108，低于系统 Label 下限）、remo-name 贴边无 inset；其余 low-contrast/undersized 判 FP（被标记元素全部落在 DESIGN.md 承诺的 token 与 Label 档内），FP 附带保留意见：3.1:1/2.9:1 与 4.5:1 的 WCAG 缺口是真实风险，属设计有意接受。

## Nielsen 启发式评分

| #   | 启发式         | 分数 | 关键发现                                                  |
| --- | -------------- | ---- | --------------------------------------------------------- |
| 1   | 系统状态可见性 | 3    | 区块失败有可重试行；积分失败「···」永久驻留成假状态       |
| 2   | 贴合真实世界   | 3    | 「一如故往」贴产品；「召唤我」无视觉锚点                  |
| 3   | 用户控制与自由 | 3    | 收起持久化 + 区块级重试；积分失败无重试路径               |
| 4   | 一致性与标准   | 2    | 两个宪法外灰；按压态三档 opacity 无过渡；分类标签两种层级 |
| 5   | 错误预防       | 3    | 门控正确，首页无危险操作                                  |
| 6   | 识别而非回忆   | 3    | tabBar/logo/收起开关识别性强                              |
| 7   | 灵活性与效率   | 2    | 下拉刷新 + 折叠记忆；再买一次零路径                       |
| 8   | 美学与极简     | 3    | 玫瑰纪律佳（渐变仅 2 处）；未登录双 CTA 拥挤              |
| 9   | 错误识别与恢复 | 3    | 错误恢复行是全页最好工程决策；扣积分「···」               |
| 10  | 帮助与文档     | 2    | 无帮助入口；球=助手映射未建立                             |

## 优先问题

[P1] 辅助文字可读性地板塌陷（A/B 双确认）：hero-meta/row-meta #b5a9ac（2.27:1）、member-sub/progress-text #9a8f92（3.13:1）、字号 20rpx=10.4px、悬浮球标签 18rpx=9.36px——等级进度等复购钩子在户外/低端屏不可见。修：可读性地板进 DESIGN.md（删 #b5a9ac；句子一律 ≥22rpx；remo-name 提字号或去文字）。→ typeset

[P1] 未登录首屏双登录 CTA 且价值后置：今日为你卡与会员卡先后推销登录，5 个可见动作超工作记忆上限，唯一免登录内容压到折叠线下。修：首屏唯一登录入口，排序对调或精选前置。→ onboard

[P2] 调色漂移：#b5a9ac/#6d5c5e 不在色板，实存 4 档暖灰而非声明的 2 档。修：DESIGN.md 命名 tertiary 档，grep 收编裸 hex。→ document

[P2] 按压反馈词汇漂移且无过渡：0.85/0.7/0.6 三档并存且无 200ms transition，瞬时跳变。修：收敛到规范值补 transition，或正式收录三档进 DESIGN.md，二选一。→ polish

[P3] 积分失败「···」永久态 + member-info 列 129px（8 字截断名存实亡）。修：失败态显式化 + 可点重试；padding 收 20rpx 或昵称区弹性宽。→ harden

## Persona 红旗

Casey：10.4px meta + 2.27:1 对比，户外不可读；「AI Remo」9.36px 接近不可辨认。
Jordan：双登录推销、价值后置，「专属服务」是无法评估的抽象承诺。
Riley：积分失败永久「···」无重试；129px 列宽使 8 字截断规则失效。

## 次要观察

- 置顶大卡白底封面裁切后近乎全白，第一张内容卡锚点软弱
- 多篇无图文章时列表变重复 logo 墙，160rpx 下 logo-mark 过重
- progress-fill 90° 渐变违反「135° 唯一」——规则该补例外
- 文章 meta 三段同色同级，阅读数可省略
- section-header 布局节奏不对称
- 页面以价签收尾，叙事缺「关系拍」

## 挑衅性问题

1. 会员卡承载「这里认识我」，却排在今日为你之后——第一眼属于「老友认出了你」还是「系统想起了任务」？
2. 一成豆沙执行极严：常驻渐变只剩悬浮球，新会员可能终生见不到品牌最贵重的材质——还在承担「贵重感」吗？
3. 开场顾问问候、结尾「明天见」轻提醒，会不会比「登录推销→货架」更贴复购北极星？
