# Backlog — 已确认待做任务池

> **文档定位**：承接 ROADMAP 之外的任务明细——「已确认要做、尚未排期/进行」的 epic 级任务。
> 规则：新想法过 vision 红线（vision §1）与六元组后进本池；排期后由 ROADMAP 阶段承载；完成后回写 ROADMAP 并从本池移除。
> 引用规范：本池只写「做什么/为什么/来源」，功能规格引用 PRD 编号。

## Phase 2.5 · MVP 缺口包（来源：mvp.md 五步骤 + vision §25，2026-09-24 确认）

| #   | 任务                                     | 说明                                                                                                                                                                                                                                                                                      | 来源                      |
| --- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | 公域订单库导入 + 订单号/手机号核销领积分 | **已落地（2026-10-13）**，抖音 Excel 导入 + 订单号核销，见 ROADMAP 台账；TMALL 平台/抖店 API 拉单预留                                                                                                                                                                                     | mvp.md 步骤 1             |
| 3   | 记忆库雏形 + 关系摘要卡                  | **部分落地（2026-10-09 画像段落化：`Contact.profileSummary` 一段话画像 + 事件驱动节流 + Cron 兜底，覆盖数据基础）**；剩余：偏好/禁忌结构化写入（含来源与置信度）+ 侧边栏「关系摘要卡」展示（对齐 vision §8：标签不是记忆）                                                                | mvp.md 步骤 3 / vision §8 |
| 4   | 采纳率统计报表                           | `SendEvent` 已采集 adopted 数据；工作台采纳率卡 + /copilot 策略分布已有；剩余：按日趋势折线（需新按日聚合端点）+ 按销售细分 + 弱采纳（复制）口径区分                                                                                                                                      | mvp.md 北极星             |
| 6   | ~~领域可配置包~~                         | **已落地（2026-10-14，缺口包⑥）**，见 ROADMAP 台账当日条目：INDUSTRY_CONTEXT/INDUSTRY_KEY 平台参数 + Prompt 分层注入 4 场景 + 知识库页三件套 Markdown 导入；首个真实行业包为 FDE 交付物非代码。原方案：prompt 分层拼装（`INDUSTRY_CONTEXT`）+ 知识库 Markdown 三件套导入 + `INDUSTRY_KEY` | vision §25 / PRD D11      |
| 7   | 商家提货核销 API（兑换卡/礼品单）        | 线下提货场景：订单号/券 token 原子核销 → COMPLETED；与取消路径协同；方案细节见 09-23 讨论                                                                                                                                                                                                 | Phase 2.5 M5 剩余         |

**手机号 AES-256 列级加密——显式后置（2026-10-14 评估拍板）**：全仓盘点 `User.phone` 是唯一真实明文 PII（现网量小），`Contact.phone` 无写入点为空列，`Address.phone` 为快递面单/微信发货上报功能性字段不宜加密；加密代价 = 3 处模糊搜索改精确 hash 匹配。**触发条件（满足其一即启动）**：① 落地「订单号+手机号后 4 位防冒领」时（同一次迁移+回填+查询改造打包）；② 接入第二条公域渠道或 ExternalOrder 开始存明文手机号；③ 商家合规审计硬要求。备用基线：phone 存密文 + `phone_hash` SHA-256 等值列、`PHONE_ENCRYPTION_KEY` 走 .env 强要求不降级、`common/crypto/phone-crypto.service.ts` 收口读写、回填脚本、展示统一脱敏。

## Phase 3 · 扩展（来源：原 Phase 3 规划，排序待定）

| #   | 任务                     | 说明                                                                               |
| --- | ------------------------ | ---------------------------------------------------------------------------------- |
| 1   | 会话存档调研（头号）     | 付费会话存档 + 双告知合规 + 员工授权；记忆库/意图引擎的核心数据源（vision 升级项） |
| 2   | 群聊销售                 | 企微客户联系 API 新集成面；@提及触发 AI；前置权限与合规调研                        |
| 3   | 定时推送                 | `PushTask` + 调度 + 限速发送 + admin 页；依赖 unionid 定向                         |
| 5   | 对话质检                 | ConversationSession 加 qc 字段；夜间 LLM-as-judge 抽检 + admin 质检页              |
| 6   | 销售漏斗聚合             | LandingPageView → Session → sendPaymentCard → Order PAID 漏斗图（埋点已落地）      |
| 7   | EscalationQueue + 队列页 | PRD 遗留；PENDING 订单超时关单（expireAt 已埋）；会话超时提醒                      |
| 8   | 发货履约物流展示         | 小程序订单物流状态；第三方物流跟踪再评估                                           |

## V2 · 概念基建（来源：vision §4 四层概念模型，2026-10-14 提出）

> vision §4 新增四层概念模型与演进方向，并明确「事件流 → 记忆 + 授权（红线级）→ 意图 → Agent 编排收敛」的演进次序。以下为**认知层实体**（现有概念向下扎根的那一层），方向已确认、尚未排期；功能规格引用 PRD §三点五「愿景对齐」表。
> 注：Agent 编排归一见本文件「待决策 · 架构归一」节；记忆 v1 雏形（画像段落化）见上方「Phase 2.5 · MVP 缺口包」#3。

| #     | 任务                        | 说明                                                                                                                                                                                                                                                                                                | 来源                      |
| ----- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| ~~1~~ | ~~统一事件流 Event~~        | ✅ 已落地（2026-10-14）→ 移入「已出池」                                                                                                                                                                                                                                                             | vision §4.3 / PRD §三点五 |
| ~~2~~ | ~~记忆库 Memory（结构化）~~ | ✅ 已落地（2026-10-18 ContactMemory，→ 移入「已出池」）：`contact_memories` 表（六类偏好/禁忌/周期/历史/场景/授权，来源+置信度+可查改删+行级锁）+ 画像引擎双产出提取 + KF/侧边栏记忆卡注入 + admin `/kf/memories` + sidebar 记忆卡（见 ROADMAP 当日条目；遗留：逐事件 lineage、C 端自查记忆另立项） | vision §8 / §4.3          |
| 3     | 授权 Consent                | scope / 撤回 / 可联系时段 / 频率上限，作为主动触达前置闸门（红线 3）                                                                                                                                                                                                                                | vision §16 / §4.3         |
| 4     | 长期意图 IntentRecord       | 会话级 `IntentCategory` / `KfRouteIntent` 升为跨会话实体，带证据引用与有效期                                                                                                                                                                                                                        | vision §9 / §4.3          |
| 5     | 触达实体 Touch              | 把 `SendEvent`（仅事后流水）升级为事前闸门：授权 + 频率 + 状态校验 + 审计                                                                                                                                                                                                                           | vision §12 / §4.3         |

## 待决策 · 架构归一（2026-10-13 提出，当日晚 Phase 1/2 已落地）

- **Agent 运行时归一**：当前 weSale 内部三套 agent 运行时并存（Boss Agent 自研 loop / KF 管线解释器 AgentPipeline / 商城 ConversationEngine），Loom 脚手架又落地了第四套（三层架构：pi 底座 + YML 编排，ADR-005）。四者概念同名不同形（AgentRun/工具注册表/配置模型各异）。需决策：weSale 是否收敛、以哪套为基座、何时收敛。影响缺口包⑥（领域可配置包）与 Phase 3 意图引擎的实现落点。
  - **✅ 已收敛部分（2026-10-13）**：loop 三合一（`runToolLoop` 内核 + Boss 流式/KF/mall 场景壳，`LlmClientService.chatWithToolsStream` 统一门面；修复 Boss 缺 reasoning_content 回填（thinking 模型 400）与埋点缺口）；编排双源确认为 seed upsert 模式并记录约定（api CLAUDE.md）。评估结论：KF 管线家族为骨架、ConversationEngine/ToolRegistry/AgentProfile 为正确分层。
  - **⏸ 显式延期：pi 底座评估**——触发条件：① Phase 3 群聊销售接入时需要 `beforeToolCall` 级权限闸门（写操作工具 + human-in-the-loop）；② Loom 侧 pi 积累出可直接复用的适配经验。当前三场景全只读工具 + 白名单，pi 增量价值未过门槛。
  - **⏸ 不做：工具注册表合一（2026-10-13 拍板）**——保持三实例（agent-runtime / KF / mall）+ `conversation/tools` 共享工厂现状。工具复用已由共享工厂解决（`self-service-read.tools` KF/mall 双端一份定义）；三实例的实例隔离承载能力红线（mall 物理无 create_package_order）。合并需域标签 + `allow=null` 语义反转，当前规模下收益不成比例。触发条件：工具涨至数十个、跨域复用变频繁（如 admin 工具进 KF 管线）时按「AgentToolDef 域标签 + toToolSpecs(scope, allow)」方案重评。
  - **⏸ 不做：KfPipelineInterpreter 独立泛化（2026-10-13 拍板）**——现状是 KF 接待语义的解释器（11 步全 KF、依赖 8 个 KF 服务、单消费者），位置诚实；通道无关层已由 ConversationEngine 承担（KF+mall 双消费者）。搬 agent-pipeline 会与 WechatKfModule 循环依赖。触发条件：Phase 3 群聊销售接入且需可配置编排——届时通用步骤（toolCall/knowledgeRetrieve/branch）沉淀为引擎核心 + 通道步骤注册制，引擎落 agent-pipeline（配置+引擎合一）。

## 已出池（完成后移除，留档索引）

- ~~统一事件流 Event（V2 概念基建 #1）~~ → **已落地（2026-10-14）**，见 ROADMAP 台账当日条目：只追加 `events` 表 + `EVENT_CATALOG`（shared SSOT）+ 四源 best-effort 双写 + 进程内订阅；首个消费者 AgentTrigger `ON_EVENT`（事件驱动触发，动作白名单/P1 红线不变）。事件字典与首批类型清单见 `docs/dev/system-spec.md` §2.3
- ~~积分+微额支付换购~~ → **已落地（2026-10-14，缺口包⑤）**，见 ROADMAP 台账当日条目：`Gift.cashPriceFen` 换购单走既有 prepay 链路 + 超时关单 Cron + 退款回调补偿编排
- ~~M6 任务引擎~~ → 已排期为 Phase 2.5 最高优先（2026-09-24，MVP 闭环终点）→ **已落地（09-24）**，见 ROADMAP Phase 2.5
- ~~Phase 3 #4 朋友圈辅助~~ → **已提前落地（2026-09-30，Phase 3 首项）**，见 ROADMAP「六、Phase 3 规划」；一期范围：MomentDraft + moment_post 场景 AI 生成 3 版文案 + 人工下发 add_moment_task（成员企微客户端确认发表）；二期候选：视频/链接附件、客户标签圈选（external_contact_list）、成员级确认跟踪
- ~~2 人设化动态欢迎语~~ → **已落地（09-29）**，见 ROADMAP 台账：通道改为企微官方 `send_welcome_msg`（原「KF 自动发送」在无 KF 会话主场景不可行且与 PRD N3 ③ 红线冲突）+ LLM 实时生成 + 统一 AI 配置中心 `AgentProfile`（kf_reception/welcome_msg 两场景，KF 人设轻量迁入）
