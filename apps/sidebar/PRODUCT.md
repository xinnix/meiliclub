# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

商家（电商/私域品牌）的销售顾问为主，客服人员为次。他们是企微员工（Member 身份），在日常客户聊天窗内打开侧边栏，边聊边用 AI 辅助人工成交。客服接待的另一条线走 KF 全自动双轨，不经本侧边栏。

## Product Purpose

如故 Remo Copilot——企微侧边栏销售驾驶舱：让销售顾问在聊天窗口内直接读数（客户画像、意图、跨客户待办）、拿判断（「现在」段的 LLM 情绪解读与行动判断）、AI 起草回复（可编辑后发送）、递产品/优惠券卡片、粘贴对话补记录。存在的理由是增长链路第三环：微信客服 AI 接待 → 加企微好友 → **人工成交由 AI 辅助** → 小程序积分复购。成功的北极星是 Copilot 采纳率 ≥40%（SendEvent 按来源分层归因）。

## Positioning

只生成、不发送：Copilot 产出话术与卡片，每一次发送都由销售在企微客户端手动确认（PRD 红线 P1，严禁静默/批量自动发送）。与 KF 全自动接待双轨并行（红线 P2）——一个管规模化接待，一个管高价值人工成交。企微 API 读不到私聊消息（决策 D3），靠画像聚合、记忆库与销售手动粘贴对话补足上下文；「先给判断再给话术」的驾驶舱结构是纯话术生成工具不具备的。

## Operating Context

- 运行环境：企微客户端聊天工具栏 webview（iframe H5），构建产物同域托管于 NestJS `/sidebar/`，随 api 镜像发布，无独立容器。
- 身份：OAuth2 snsapi_base 静默授权 → 2h 短期 Member JWT（仅限 `/sidebar/*`）；token 存 localStorage——每个聊天的侧边栏是独立 webview，sessionStorage 不共享。
- 环境限制：窄栏（样式上限 480px）；企微 JS-SDK（`getCurExternalContact` / `sendChatMessage` / `previewImage` / `openEnterpriseChat`），`getCurExternalContact` 仅聊天工具栏可用；iOS/Mac 过早调 agentConfig 会静默失败需延迟注册；Mac 发小程序卡片需企微 ≥4.1.26；发送动作 PC 端再点一次、移动端逐条确认。
- 三个路由面：主面板（默认，跟进+推荐两 Tab）、只读交接深链页（`#/handoff`，企微应用消息卡片打开）、物料页（`#/materials`，F10 素材维度，不绑客户）。
- 开发验收：`#/dev` 全量 mock 预览路由（仅开发构建），本地无法进企微 JS-SDK 环境时用它截图验收。

## Capabilities and Constraints

- 主面板两 Tab：跟进（任务待办、客户画像/记忆卡、常驻贴对话输入框、AI 起草——判断与话术一次生成、回复可编辑、发送/复制/发卡、记录区）+ 推荐（纯规则推荐引擎 S1-S6 打分、商品/券列表与搜索、AI 券建议一键确认）。2026-10-28 两 Tab 改版落地；2026-11-06 档位下拉下线（策略由 LLM 自主定，归因 `AUTO`）、回复卡编辑态上线。
- 交接卡：转人工时生成五字段交接摘要（客户诉求 / AI 已答 / 情绪 / 关键记忆 / 建议动作），深链页只读查看 + 一键跳聊天窗。
- 红线约束见 Positioning（P1 人工确认、P2 双轨）；每条话术/卡片的采纳必须可归因（SendEvent 四类来源：COPILOT / TASK / PRODUCT_CARD / COUPON_CARD）。
- 未决产品事实：**真机 E2E 未跑**——两 Tab 改版后仅在 dev mock 环境验收，真实企微客户端内的交互与数据表现待验证。在此之前不得宣称真机可用。

## Brand Commitments

- 对外名：**如故 Remo**（界面与对外文案统一用此名，包名 `@wesale/*`、repo 保持 weSale 不变）。
- 侧边栏产品名呈现为「如故 Remo Copilot」。
- 术语表：客户画像（非「客户档案」）、交接卡/交接摘要、素材库、话术、销售任务/待办、驾驶舱（叙事用法）。
- 视觉方向（2026-11-04 拍板）：主面板走**类目标准（canon）**——干净的白底工作台、标准控件，工艺基线与**企业微信/微信**同气质（生态原生质感），不追求风格化表达；品类惯例以全保真执行，不夹带私货。

## Evidence on Hand

- 产品定义：`docs/product/prd.md` F4 章节（SSOT）、红线 P1/P2、决策 D2/D3/D5/D7/D9；`docs/product/feature-overview.md` §3「销售顾问端」专章；`docs/business-overview.md`「聊天侧边栏·智能副驾」。
- 实施记录：`docs/ROADMAP.md` 侧边栏两 Tab 改版（2026-10-28）、采纳率口径切换（2026-10-29）条目。
- 验收素材：`apps/sidebar/src/dev/mock.ts` 全量 mock 数据。
- 缺口（不得伪造）：无真实用户使用记录或访谈、无真机 E2E 结果、无采纳率实盘数据快照。

## Product Principles

1. **人在环上**：Copilot 是副驾不是代驾——发送确认权永远在销售手里，产品绝不为效率侵蚀这条线。
2. **上下文即优势**：拿不到的私聊消息，用画像 + 记忆 + 粘贴对话补回来；上下文的厚度决定话术的准度。
3. **读数先行**：先帮销售判断「现在该说什么」，再帮他把话说好；结论优先于素材。
4. **安静服务**：窄栏里不打断聊天主流程，每个元素都在为成交服务，没有装饰性内容。
5. **可归因**：每一次递送都可追踪来源与采纳，北极星不是口号而是可下钻的口径。
