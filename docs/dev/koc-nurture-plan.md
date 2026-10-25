# KOC 培育方案（koc-nurture-plan）

> 状态：**调研定稿，未排期**（2026-10-24。用户确认「后期处理」，本文是届时直接输入；文件路径/行号以 2026-10-24 代码基线为准，届时有漂移以代码为准）
> 关联：`docs/product/vision.md` §9/§13/§15/§17/§23（产品定义源头）、§1 红线 + 防走偏检查清单、§2.2 公域红线、§14 六运营环节、§22 风险对策；`docs/product/backlog.md`（任务池挂账条目）；`docs/ROADMAP.md`（触发动作注册表缓做裁决）；`docs/dev/system-spec.md` §2.2（触发信号唯一具体化）
> 问题提出：vision §15 场景 5「KOC 培育」自愿景立稿起一直是空转占位——触发条件「高质量反馈」在系统里零实现（无事件类型、无分类维度、无标记字段、无产出通道、无指标口径）。本文基于 2026-10-24 全仓审计，把「识别 → 标记 → 培育 → 产出 → 度量」五环的可复用基建与缺口盘清，并给出不破红线的分阶段路径。
> 立项规则提醒（docs/README.md 配合规则）：排期时功能规格须进 PRD（F 编号），本文降级为实现参考；进池须过 vision §1 红线 + §23 六元组，草案见 §4/§5。

---

## 1. 产品定义：文档里 KOC 现在是什么

| 位置                                 | 定义                                                                                                                              | 备注                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| vision.md:343-347 §15 场景 5         | 触发=高质量反馈；动作=邀请试用、鼓励发布；指标=KOC 产出、口碑转化                                                                 | 五场景中唯一没有「人工」行也没有「禁止」行的场景；禁止约束在 §13 状态机以「过度商业化」出现 |
| vision.md:291-302 §13 生命周期状态机 | 「推荐者」为 8 态终态：进入条件「高满意/KOC」，允许试用/发布/推荐，禁止过度商业化，不退出                                         | 「活跃复购」态的允许动作已含 KOC；「流失」态可退出到「推荐者」                              |
| vision.md:223 §9 意图引擎            | 「高满意/KOC 候选」列为示例意图，受三规则约束：**可解释（引用哪些事件、哪些记忆）／有有效期／低置信度不自动触达（转人工或静默）** | 本方案 §6 Phase A 的可解释性要求源于此                                                      |
| vision.md:313 §14 六运营环节         | KOC 培育属第 6 环「召回推荐」（沉默预警、低打扰召回、KOC 培育、老客推荐）                                                         | 与「老客推荐」共享归因基建缺口（见 §2.5）                                                   |
| vision.md:378 §17 指标体系           | 「KOC 产出」列入新指标；「信任 NPS」同列                                                                                          | 两者均无计算口径，本方案 §9 给出建议口径                                                    |
| vision.md:389 §20 里程碑             | KOC 归属愿景 **M3 规模化**（多 Agent、KOC、用户侧 Agent 接口、行业包）                                                            | 注意 vision M0-M3 与 ROADMAP Phase M1-M6 是两套体系（vision.md:5）                          |
| system-spec.md:80 §2.2               | 触发信号唯一具体化：「**主动发使用反馈** = KOC 培育信号」                                                                         | 该事件类型不在 EVENT_CATALOG（见 §2.1）                                                     |
| system-spec.md:34                    | `LifecycleState` 实体（state/entered_at/exit_condition/trigger_event）已定义未实现                                                | PRD 愿景对齐表与 backlog 均无此行；「推荐者」状态机整体属 V2 概念基建，本方案不含（§8）     |

**立项状态**：PRD 全文 0 处 KOC（意图枚举 `KfRouteIntent/IntentCategory` 无此项，愿景对齐表无状态机行）；backlog 0 处；ROADMAP 唯一记录是「美妆行业包 KOC 未含」（ROADMAP.md:346）。**KOC 在数据层与任务池均零落地。**

**术语防混淆**：mvp.md 的「试用装」（步骤 1 扫码领试用装引流 / 步骤 4 19.9 元试用卡片逼单）与 KOC 的「邀请试用」（对高满意老客的口碑动作）是**同词异义、不同漏斗位置**。前者走积分/兑换卡/微额支付通道已落地；后者本方案 Phase B 另建履约钩子，勿复用拉新话术。

---

## 2. 现状盘点（2026-10-24 代码审计）

### 2.1 信号侧——「高质量反馈」今天不存在，但管道骨架现成

**客户消息进来的唯一链路**：`handleCallbackAndSync`（kf.service.ts:173）→ `syncKfMessage` 游标拉取（KfSyncCursor + Redis 锁）→ `batchPersistMessages`（:341，单事务 upsert Contact/ConversationSession + createMany 消息）→ 仅 origin=3 且 text 的新消息防抖后进 `executeAutoReply`（:623）。

**可复用**：

| 基建                     | 位置                                                                                                                                                                                                                         | 对 KOC 的意义                                                                                                                                                                                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 统一事件流               | `EventService.emit`（event.service.ts:26-63）+ `infra/shared/src/event-catalog.ts:105-176`                                                                                                                                   | Event 表 type 是 String + zod 目录校验，**加事件类型免 DB 迁移**；EventReplayService 补扫兜底（2s 回看窗 + 24h 冷启动），幂等靠消费侧 (triggerId,eventId) 唯一索引                                                                                                                                                         |
| 消息双写点               | kf.service.ts:508-545                                                                                                                                                                                                        | 客户/客服消息已双写 `conversation.message_received/sent`，新反馈事件可在同一位置 emit                                                                                                                                                                                                                                      |
| 消息级分类器             | `KfIntentService.classify`（kf-intent.service.ts:33-98，场景 `kf_intent`，出参 intent/confidence/recommendedProductId，8s 超时+降级）                                                                                        | 「独立 LLM 分类场景」的完整先例：加场景键 + seed AgentProfile 行 + 专用 Service 走 `llmClient.chatJson` + shared 定义出参 zod + parse 函数                                                                                                                                                                                 |
| LLM 场景化路由           | `AgentProfileSceneKeySchema`（shared index.ts:1566-1590，17 个场景键）                                                                                                                                                       | 加「反馈质量判定」场景是标准扩展动作                                                                                                                                                                                                                                                                                       |
| LLM 可观测               | LlmCallLog 埋点（traceId/sceneKey/refType/refId）                                                                                                                                                                            | 新分类场景自动进用量看板，可评估判定成本                                                                                                                                                                                                                                                                                   |
| **白捡信号：朋友圈互动** | `moment-publish.service.ts` `syncInteractions`（get_moment_comments 按发表成员逐人分页查询，条目身份 `external_userid ?? userid` 二选一不同时出现，likeList/commentList 各截断 500，存 `MomentDraft.interactions`，6h 节流） | 已抓到客户级点赞/评论但**零业务/自动化消费方**（仅 admin 只读展示：草稿互动列 tooltip、任务分发抽屉计数；且 tooltip 按 memberName 表即员工 userid 渲染，external_userid 客户条目显示为空）——给点赞/评论客户 emit 事件是零 API 成本的 KOC 候选补充信号；落标签时须按条目 `external_userid` 字段过滤，否则内部成员点赞会混入 |

**缺口**：

- 意图枚举（`KfRouteIntent`：OFF_TOPIC/CONSULT/SALES/AFTERSALE/UNKNOWN）**无任何正面反馈/满意度维度**；「用着特别好/回购了」今天全部落 CONSULT，事后无法检索。
- EVENT_CATALOG 10 种类型（conversation×2 / trade×5 / lifecycle.friend_added / touch.message_sent / behavior.page_viewed）**无反馈/口碑类**；AgentTrigger ON_EVENT 只能挂目录内类型。
- 已知脱节：`ConversationMessagePayload` 预留了 `routeIntent/aiIntentLevel` 可选字段但 emit 时未填——分类结果与事件流断裂，Phase A 顺手修。
- 客户原始消息行（origin=CUSTOMER）**零分类字段落库**（routeIntent 等只写在 AI 回复消息上）——「这名客户历史说过哪些好话」无法结构化查询。
- 唯一的情绪分类在转人工交接摘要（`kf_handoff` 场景 `KfHandoffSummary.emotion`），方向负面、只进 ESCALATION 任务 payload 不落档案——正面信号侧没有对称物。
- 画像/记忆无满意度维度：`customer_profile` 场景抽取优先级（喜好/消费习惯/禁忌/关注点）不含满意度；`ContactMemoryType` 六类（TABOO/PREFERENCE/CYCLE/HISTORY/CONTEXT/AUTHORIZATION）无反馈/口碑类（Prisma enum，加类需迁移）。

### 2.2 身份侧——标记挂哪

**可复用**：

- `Contact.tags Json`（schema.prisma:570，`[{name, source, refId, at}]`）是唯一现成语义标记挂点。source 值域 CHANNEL/LIVECODE/BEHAVIOR/MANUAL；LIVECODE 已有落库先例（external-contact.service.ts:223）；**分群 DSL 的 `tag` 条件现成可筛**（names 1-10, match any|all, sources 白名单）。
- OneID 桥：`Contact.userId ↔ User`，双向可查（积分发 User、任务派 Contact）。

**缺口**：Contact/User 均无 kocStatus/等级/满意度字段；`Contact.intentLevel` 是销售意向强度（UNKNOWN/LOW/MEDIUM/HIGH/CLOSING），**语义非 KOC 身份，不可复用**；tags 是轻量语义层，无状态机/无时间线/无产出记录能力。MEMBERSHIP 等级仅 `minPaidAmountFen` 消费单轴。

### 2.3 触达侧——培育动作被现有红线锁死，且锁得对

**硬约束（三条，均不可绕）**：

1. `AgentTriggerAction` 白名单注释硬红线「只有产出任务/内部数据的动作，无任何发送类动作值可存在，不可配置绕过」（schema.prisma:1516-1584 注释）；agent-trigger 模块依赖图禁止 import 任何消息通道。
2. 企微 API 无「直接私发客户」封装：KF 出站是回复驱动（send_msg_on_event 单次 code；接待中 send_msg 受 95018 状态机约束）；群发 `add_msg_template` 需成员客户端确认；朋友圈 `add_moment_task` 是**发表者维度**不是受众维度。
3. 2026-10-22 架构裁决（ROADMAP.md 台账当日条目）：「事件→发送」永不建直通路径（保 P1 红线结构性，welcome_msg 先例）；触发动作注册表 + RUN_PIPELINE + 编排链 UI 全部缓做，**重访扳机 = 第 4 个触发器动作出现 / 第二个 kf_reception 形态场景 / 商家提出配不了的自动化**——即 KOC 若新增触发器动作会踩扳机，故本方案不新增（§7 决策 3）。

**因此培育动作的现成范式只有一条：触发 → CopilotTask → 销售人工执行**（复购提醒 TASK_REPURCHASE_OFFSET_DAYS、KF 转人工 ESCALATION 均是此模式）。

**可复用**：

| 基建                | 位置                                                                                                                                                                           | 对 KOC 的意义                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| CopilotTask 引擎    | schema.prisma:1351-1374；`sourceType+sourceId+taskType` 联合唯一幂等；assigneeId 解析 Contact.owner；侧边栏「待跟进」消费；30 天未处理 Cron 降级 EXPIRED                       | 建 KOC_NURTURE 任务只需扩 `CopilotTaskType` 枚举（Prisma enum，需迁移）+ payload 契约；幂等/派单/呈现/过期全白得 |
| 内联建任务先例      | `dispatchHandoff`（kf-escalation-router.service.ts:180-217）在判定链路里直接 createTask + 企微应用消息通知销售                                                                 | KOC 判定服务内联建任务照此先例，**不新增触发器动作**（避开 §2.3 重访扳机）                                       |
| 侧边栏 1:1 定向发卡 | `SidebarCouponService.issue`（sidebar-coupon.service.ts:48，服务端反查 contactId 不信任前端 → Coupon token → ww.sendChatMessage 小程序卡片）                                   | 「邀请试用」的销售侧履约钩子：0 元兑换卡即试用券，券实例级可追踪（claimedUserId/expireAt）                       |
| 带参小程序码        | `material.generateQr`（scene=`c=<campaign>` ≤32 字符，即生成即下载）                                                                                                           | KOC 专属活动页的渠道级归因钩子                                                                                   |
| 计划群发            | F11 Campaign：分群 × 内容(TEXT/IMAGE/LINK/MINIPROGRAM) × 排期 → addMsgTemplate；频控闸门五参数（CAMPAIGN_ENABLED 默认关/GATE/FREQ_MIN_DAYS 7 天/ALLOWED_HOURS/MAX_RECIPIENTS） | admin 可对「KOC候选」标签人群起群发小程序卡片；频控天然防「过度商业化」                                          |
| 分群 DSL            | 11 维度含 `tag{names, match, sources}`；REACHABLE_FILTER=有 external_userid 且有归属销售                                                                                       | 圈「KOC候选」人群零新开发                                                                                        |

**缺口**：`CopilotTaskType` 仅 REPURCHASE/FOLLOW_UP/ESCALATION（Prisma enum 需迁移）；CampaignContent 无 coupon 类型（群发不能带券实例）；AgentTrigger ON_EVENT 只做 eventType 字符串相等，**无条件/payload 过滤/置信度阈值/冷却**（但本方案判定在 emit 前完成，事件本身即高分信号，不需要条件评估）；GenerateTaskParamsSchema v1 选人条件硬编码「有主且近 N 天无互动」不可按标签圈人。

### 2.4 产出侧——最大的真缺口

- **小程序无 UGC 入口**：26 个页面纯商城+只读（article 仅 admin 发布的只读展示）；无社区/晒单/评价页；无 `requestSubscribeMessage`（订阅消息零调用，无法主动通知用户）。
- 内容任务分发终点是内部员工：`ContentTask.assigneeId→Employee`，物料页在企微侧边栏（`/sidebar/#/materials/:id`）——无法把素材派给客户。
- 客户自己的朋友圈/小红书**无 API 可抓**，且 vision §2.2「跨平台滥用数据」红线 + ContentTaskChannel 注释「公域禁止注入 ContactMemory」硬隔离既存。
- `PointsReasonCode` 仅 6 值（REGISTER_WELCOME/ORDER_PAID/ORDER_REDEEM/ORDER_REDEEM_REFUND/ADMIN_ADJUST/EXTERNAL_ORDER_REDEEM）——DB 列是 String，**扩 shared zod 枚举免迁移**；`idempotencyKey=${reasonCode}:${业务键}` 幂等模式可复用。
- 无产出实体：ContentTask/MomentDraft 全链路主体是商家与员工（无 contactId/userId 字段）；`ContentAsset.ownerType/ownerId` 有无 FK 多态先例但语义是素材归属。
- 无用户级邀请归因：无 referrer 字段/邀请关系表/个人邀请码；`scene=c=` 仅渠道级。

### 2.5 度量侧

「KOC 产出」「口碑转化」（vision §15/§17）均无口径无看板；settings-catalog 15 组配置无 KOC 位（业务配置进 DB SystemSetting 是项目硬约定）。口径建议见 §9。

---

## 3. 总体思路：五环闭环

```
①识别                ②标记              ③培育（人工）            ④产出回收              ⑤度量
高质量反馈判定 ──→ Contact.tags      ──→ CopilotTask(KOC_NURTURE) ──→ KocContribution    ──→ admin 看板
（LLM 场景+事件）   「KOC候选」标签     （派归属销售，侧边栏执行）   （晒单表单/人工登记）   （KOC 产出/口碑转化）
     ↑                  │                    │                        │
朋友圈互动信号 ────────┘          邀请试用：侧边栏定向发卡        积分奖励(KOC_POST)
（syncInteractions 白捡）          （0 元兑换卡=试用券）          带参码/邀请归因
```

核心判断：

1. **识别在 emit 前完成**——事件本身即高分信号，绕开 AgentTrigger 无条件评估的缺口，也不需要给触发器加条件 schema。
2. **触达永远经人**——判定只产「任务+解释」，发送是销售在侧边栏人工确认；这同时满足 vision §9 低置信度不自动触达、红线 7 发券可审计、§13 禁止过度商业化（频控闸门现成）。
3. **tags 起步，不做状态机**——「推荐者」终态与 LifecycleState 实体是 V2 概念基建，tags+分群已够跑通业务闭环；等状态机整体立项再升级，不为单场景建抽象。
4. **产出落在自有地盘**——UGC 入口建在小程序（提交即事件+积分），不做站外抓取。

---

## 4. 六元组草案（vision §23 格式，立项时过审用）

| 元       | 内容                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **实体** | 新表 `KocContribution`（contactId/userId/type（KOC_POST 发布与晒单合一/REFERRAL/TRIAL_FEEDBACK）/凭证链接/状态/时间）；Contact.tags 打 `KOC候选`/`KOC` 标签（source=BEHAVIOR，refId 指向判定依据事件/记忆 ID——满足 vision §9 可解释）；不新增生命周期状态字段 |
| **事件** | `conversation.feedback_positive`（KF 高质量反馈，event-catalog 加类型免迁移）；`koc.contribution_submitted`（小程序晒单提交）；`koc.moment_interaction`（朋友圈点赞/评论，可选）。注意既有裁决：事件目录按需补，落地时才加                                    |
| **触发** | 反馈判定 LLM 场景（新场景键 `feedback_quality`）→ 命中即 emit 事件 + **判定服务内联建 CopilotTask**（照 KF_ESCALATION 先例）。不加 AgentTrigger 动作、不建事件→发送路径                                                                                       |
| **动作** | KOC_NURTURE 任务：销售侧边栏人工执行——邀请试用（定向发 0 元兑换卡）/ 鼓励发布（告知晒单入口+积分激励）；晒单提交自动发积分（新 reasonCode `KOC_POST`，幂等键防重复）。**无任何自动触达动作**                                                                  |
| **权限** | 任务/标签/客户读走现有权限点（`copilottask:read/write`、`contacttag:read/write`、`contact:read`）；晒单提交走小程序用户 JWT；不新增权限面                                                                                                                     |
| **指标** | KOC 产出 = 周期内新增 KocContribution 条数；口碑转化 = KOC 带参归因（campaign 参数）的新客成交数。口径定义见 §9                                                                                                                                               |

---

## 5. 红线自查（vision §1 十条中相关项 + 既有架构裁决）

| 红线/裁决                                           | 本方案落法                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 红线 3 无授权不触达                                 | 全部触达经销售人工确认（CopilotTask→侧边栏）；自动触达明确不做（Consent/Touch 是 V2 基建，见 backlog）                                                                                                                                                                                                                                                                                                                                         |
| 红线 7 不自动承诺/破例/发券（除非策略明确且可审计） | 发卡走 `SidebarCouponService.issue`（券实例+流水可审计）且由销售触发；积分奖励走 PointsLedger 幂等流水                                                                                                                                                                                                                                                                                                                                         |
| 红线 10 不用加粉率/群发打开率/核销率做核心指标      | 核心指标是 KOC 产出与口碑转化（内容/口碑语义），群发与发卡只作手段                                                                                                                                                                                                                                                                                                                                                                             |
| §9 低置信度不自动触达                               | 判定质量分 qualityScore 低于阈值（建议 0.7，落地进 settings-catalog）**只落事件：不打标、不建任务**；admin 可经事件流水观察                                                                                                                                                                                                                                                                                                                    |
| §9 可解释                                           | 任务 payload 必带判定依据（命中消息摘录 + 记忆引用 + refId）                                                                                                                                                                                                                                                                                                                                                                                   |
| §13 禁止过度商业化                                  | 培育频次受 Campaign 频控闸门 + CopilotTask 幂等防重；同一客户 KOC_NURTURE 任务设冷却（建议 30 天，幂等键含周期桶）                                                                                                                                                                                                                                                                                                                             |
| §2.2 公域数据隔离                                   | 不抓取站外内容；UGC 只从小程序自有入口收集                                                                                                                                                                                                                                                                                                                                                                                                     |
| 架构裁决（2026-10-22）                              | 「事件→发送」不建直通路径；不新增第 4 个触发器动作（避开注册表缓做重访扳机，§2.3）                                                                                                                                                                                                                                                                                                                                                             |
| 防走偏检查（vision.md:42-51，逐问回答）             | 强化授权记忆意图服务 ✅（判定引用记忆、任务可解释）；优惠券主引擎 ❌（券只作试用履约钩子非激励主轴）；企微当大脑 ❌（判定在后台服务）；未经授权触达 ❌（全人工确认）；标签当记忆 ❌（反馈证据走事件+任务 payload，不进记忆库 §10）；替代人处理情绪 ❌（培育动作由销售执行）；可审计可解释可回滚 ✅（事件+任务+积分流水三处留痕）；用新指标衡量 ✅（KOC 产出属 §17 信任类指标族）。试用/发券是履约不是拉新（与 mvp.md 试用装区隔，§1 术语提醒） |

---

## 6. 分阶段落地

> 每阶段独立可交付、独立有价值；**A+B+C 构成完整五环闭环**（Phase C 的人工登记档即可支撑指标，无需等小程序页）；A+B 先行交付「识别-培育」半环，产出暂靠人工登记补位。迁移需求：A 零迁移、B 一次迁移（枚举）、C 一次迁移（新表）。

### Phase A —— 识别与标记（信号地基，零 DB 迁移）

1. **新 LLM 场景 `feedback_quality`**：shared 加场景键 + seed AgentProfile 行（建议挂便宜模型——分类短 prompt，照 `kf_intent` 先例）+ 专用 Service（`llmClient.chatJson`，输入近期客户消息窗口 + 该客户 ContactMemory 摘要，出参 `{isPositiveFeedback, qualityScore, excerpt, memoryRefs[]}` zod 契约 + parse 函数 + 两次失败降级不 throw）。触发位：`executeAutoReply` 分类环节旁路（疑似反馈时二次判定），或客户消息入队时并行判定——落地时按成本定，倾向**仅对疑似正反馈关键词/意图的消息二次判定**控制调用量。
2. **事件目录 +1**：`conversation.feedback_positive`（payload：contactId/sessionId/excerpt/score/memoryRefs，dedupeKey=`kocfb:${messageId}`）；kf.service.ts:508-545 双写点顺带 emit；**顺手修** routeIntent/aiIntentLevel 预留未填的脱节。
3. **朋友圈互动信号接入（可选先行）**：`syncInteractions` 拿到的点赞/评论按条目 `external_userid` 字段过滤（排除内部成员点赞）后，落 Contact.tags `朋友圈互动` 标签（source=BEHAVIOR，refId=momentDraftId，复用既有实体不新增），或 emit `koc.moment_interaction`。
4. **打标**：判定命中（qualityScore≥阈值）→ Contact.tags 追加 `{name:'KOC候选', source:'BEHAVIOR', refId:<eventId>, at}`；低于阈值只落事件：不打标、不建任务（与 §5 门控规则一致）。人工可在 admin 客户详情打 `KOC` 正式标签（MANUAL 来源枚举已有，补写入入口）。
5. **settings-catalog**：新增 koc 组（判定开关/质量分阈值/任务冷却天数）。

verify：单测（判定契约/降级/幂等 emit）；E2E——发一条「用了两周真的很好用」类消息，观察事件落库 + 标签出现 + LlmCallLog 有 `feedback_quality` 场景记录。

### Phase B —— 培育任务闭环（一次迁移：CopilotTaskType 枚举）

1. `CopilotTaskType` + `KOC_NURTURE`（Prisma 迁移）；sourceType 加 `KOC_FEEDBACK`，sourceId=`${eventId}`（天然幂等）。
2. 判定服务命中高分 → 内联 createTask（payload：判定依据 + 建议动作二选一「邀请试用/邀请晒单」+ 建议话术缓存 + 冷却检查——同客户冷却期内已有 KOC_NURTURE 则跳过）。
3. 侧边栏任务卡呈现判定依据；执行动作：a) 调现有定向发卡发 0 元兑换卡（试用钩子，券模板绑试用装商品）；b) 复制晒单邀请话术（含小程序晒单页路径，Phase C 提供）。
4. admin 客户详情/任务列表能看 KOC 标签与任务来源（现有组件配置化扩展）。

verify：任务幂等（同事件重复判定不重复建单）；冷却生效；侧边栏可见可完成（sent/dismissed 回填 handledBy）。

### Phase C —— 产出回收（一次迁移：KocContribution 新表）

1. `KocContribution` 表（contactId?/userId?/type(KOC_POST/REFERRAL/TRIAL_FEEDBACK)/content+images/凭证 URL/pointsAwarded/status(PENDING_REVIEW? 直接 APPROVED 起步)/createdAt）。
2. 小程序「晒单反馈」表单页（文字+图片，走现有 upload 服务端中转；提交即建 KocContribution + emit `koc.contribution_submitted` + 发积分 reasonCode `KOC_POST`，幂等键 `KOC_POST:${contributionId}`；限频：每用户 N 天 1 次进 settings-catalog）。**最小替代**：不做小程序页则销售在侧边栏完成任务时人工登记发布链接，KocContribution 表与指标照常成立。
3. admin 看板卡：KOC 产出（新增贡献数/周期）、KOC 池水位（标签人数）、口碑转化（campaign 参数归因成交——依赖 Phase D 或先用 material.generateQr 渠道级粗口径）。

verify：提交→积分→事件→看板全链路；幂等/限频；防刷（同图重复提交拒绝或复用上传幂等）。

### Phase D —— 状态机与归因升级（对齐 vision M3，前置依赖未建，勿提前）

- 「推荐者」生命周期态（依赖 LifecycleState 实体——system-spec.md:34 已定义、backlog 尚未挂账，届时须先入池；建议与 Consent/Touch V2 概念基建同期议）。
- 用户级邀请归因（referrer 字段/个人邀请码/邀请关系表）——与「老客推荐」（vision §14 第 6 环）共享设计，宜合并立项。
- KOC 等级/权益轴（MembershipLevel 只有消费单轴）。
- 触发条件：Consent/Touch V2 基建立项时；或「老客推荐」进池时合并设计。

---

## 7. 待拍板决策点（届时先答这四个）

| #   | 决策                     | 选项与建议                                                                                                                                                                               |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 反馈判定形态             | **独立 LLM 场景（建议）** vs 扩 KfRouteIntent 枚举。独立场景不污染主接待路由、可用便宜模型、可解释性好；扩枚举省一次调用但 kf_intent prompt 膨胀且枚举被接待路由短路逻辑消费，改动风险高 |
| 2   | KOC 标记载体             | **Contact.tags 起步（建议）** vs 加 kocStatus 字段/表。tags+分群够跑闭环；状态机等 V2 LifecycleState                                                                                     |
| 3   | 触发路径                 | **判定服务内联建任务（建议）** vs AgentTrigger ON_EVENT。内联照 KF_ESCALATION 先例，避开触发器动作白名单与「第 4 动作」重访扳机；ON_EVENT 需要扩条件评估，独立工程                       |
| 4   | 小程序晒单入口本期做不做 | Phase C 两档：**人工登记起步（最小）** vs 小程序表单页。人工登记已让指标成立；表单页是 UGC 真入口，涉及小程序新页+上传+防刷，工作量约一个小模块                                          |

另需届时确认（运营/产品输入，非纯技术决策）：①试用装商品从哪来（券模板绑什么商品）；②疑似正反馈关键词清单的存放与维护方（settings-catalog 配置 vs 代码常量——进配置则商家可自助调整）；③晒单邀请话术内容来源（AgentProfile 场景人设 vs 任务 payload 预写）。

---

## 8. 明确不做（防走偏）

- **任何自动触达/自动发券**：无 Consent 前置闸门（V2 未建）+ agent-trigger 依赖图硬红线 + welcome_msg「事件→发送」结构性先例。
- **抓取客户站外内容**（小红书/客户朋友圈）：无官方 API + vision §2.2 跨平台数据红线 + ContentTaskChannel 公域硬隔离既存。
- **拉群裂变**：vision 非目标明示「不是拉群裂变工具」；KOC 在群的定位仅「群做广场」内容运营（vision.md:171），群能力整体在 Phase 3。
- **「推荐者」状态机/生命周期实体**：V2 概念基建，本方案只用 tags 不建状态。
- **KOC 等级/权益体系**：会员等级单轴现状不动，等真实运营数据再议。

---

## 9. 指标口径（建议定义，立项时随 PRD 定稿）

| 指标     | 口径                                                                                                                                                   | 数据源                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| KOC 产出 | 周期内新增 `KocContribution` 条数（按 type 细分）；辅以「KOC 池水位」（`KOC候选`+`KOC` 标签合计人数，按 source 拆分——观察机器判定→人工确认的漏斗转化） | KocContribution / Contact.tags           |
| 口碑转化 | 经 KOC 归因参数进入小程序的新客的首笔成交数/金额；过渡期用 `scene=c=` 渠道级粗口径                                                                     | Order（source+归因参数）/ material scene |
| 判定质量 | `feedback_quality` 场景调用量、命中率、人工复核纠偏率（admin 打 MANUAL 标签 vs 判定标签的一致性）                                                      | LlmCallLog / tags source 对比            |

north star 对齐：KOC 产出本质是「关系深度」产出，纳入采纳率同族的信任类指标族（vision §17 优惠券退居二线原则），不做产出量考核排名（红线 10 精神）。

---

## 10. 实施注意事项（已知坑与约束，届时少踩）

- **Prisma enum 扩值需迁移**（CopilotTaskType）；`ContactMemoryType` 同理——但本方案不动 ContactMemory（满意度维度不进记忆库，避免污染接待 prompt，反馈证据走事件+任务 payload）。
- **Event payload 只存引用+小快照**（文本 ≤120 字截断，event-catalog 契约）——判定摘录别超。
- **判定服务必须降级不 throw**（照 KfIntentService FALLBACK_RESULT 先例），KF 主链路不被反馈判定拖垮；LLM 调用自动进 LlmCallLog 可观测。
- **tags 写入用 merge 语义**（照 SidebarTagsService.deriveBehaviorTags 读取合并先例）——KOC 标签写入前查重，cap 注意（BEHAVIOR 合并 cap 12 是画像 tags 的既有约定）。
- **企微侧边栏任务卡**改 `apps/sidebar` 任务页（现有「待跟进」数据源 `listDueForContact`）。
- dev 库联调反馈判定需真实 KF 消息流（企微回调环境），本地可用 mall 匿名会话或直接单测契约。
- settings-catalog 加组后注意：运行中 api 仅 onModuleInit/setMany 时 reload（psql 直写需重启 api，走平台参数页则即时生效）。

---

## 11. 拍板记录

| 日期       | 决策                                                  | 备注                                   |
| ---------- | ----------------------------------------------------- | -------------------------------------- |
| 2026-10-24 | 调研定稿，用户确认「后期处理」，进 backlog 挂账不排期 | 本文即届时输入；四个决策点（§7）未拍板 |
