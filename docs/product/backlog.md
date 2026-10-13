# Backlog — 已确认待做任务池

> **文档定位**：承接 ROADMAP 之外的任务明细——「已确认要做、尚未排期/进行」的 epic 级任务。
> 规则：新想法过 vision 红线（vision §1）与六元组后进本池；排期后由 ROADMAP 阶段承载；完成后回写 ROADMAP 并从本池移除。
> 引用规范：本池只写「做什么/为什么/来源」，功能规格引用 PRD 编号。

## Phase 2.5 · MVP 缺口包（来源：mvp.md 五步骤 + vision §25，2026-09-24 确认）

| #   | 任务                                     | 说明                                                                                                                                                                                                                       | 来源                      |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | 公域订单库导入 + 订单号/手机号核销领积分 | 抖音/天猫订单 Excel 一键导入白名单；小程序输订单号/手机号匹配后入账积分（幂等防重）                                                                                                                                        | mvp.md 步骤 1             |
| 3   | 记忆库雏形 + 关系摘要卡                  | **部分落地（2026-10-09 画像段落化：`Contact.profileSummary` 一段话画像 + 事件驱动节流 + Cron 兜底，覆盖数据基础）**；剩余：偏好/禁忌结构化写入（含来源与置信度）+ 侧边栏「关系摘要卡」展示（对齐 vision §8：标签不是记忆） | mvp.md 步骤 3 / vision §8 |
| 4   | 采纳率统计报表                           | `SendEvent` 已采集 adopted 数据；admin 出采纳率趋势（北极星 ≥40%）                                                                                                                                                         | mvp.md 北极星             |
| 5   | 积分 + 微额支付换购                      | 9.9/19.9 邮费型换购走 JSAPI（金额独立计算，不碰通用支付链路金额语义）                                                                                                                                                      | mvp.md 步骤 4 / PRD F6    |
| 6   | 领域可配置包                             | prompt 分层拼装（`INDUSTRY_CONTEXT`）+ 知识库 Markdown 三件套导入 + `INDUSTRY_KEY`                                                                                                                                         | vision §25 / PRD D11      |
| 7   | 商家提货核销 API（兑换卡/礼品单）        | 线下提货场景：订单号/券 token 原子核销 → COMPLETED；与取消路径协同；方案细节见 09-23 讨论                                                                                                                                  | Phase 2.5 M5 剩余         |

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

## 待决策 · 架构归一（2026-10-13 提出，当日晚 Phase 1/2 已落地）

- **Agent 运行时归一**：当前 weSale 内部三套 agent 运行时并存（Boss Agent 自研 loop / KF 管线解释器 AgentPipeline / 商城 ConversationEngine），Loom 脚手架又落地了第四套（三层架构：pi 底座 + YML 编排，ADR-005）。四者概念同名不同形（AgentRun/工具注册表/配置模型各异）。需决策：weSale 是否收敛、以哪套为基座、何时收敛。影响缺口包⑥（领域可配置包）与 Phase 3 意图引擎的实现落点。
  - **✅ 已收敛部分（2026-10-13）**：loop 三合一（`runToolLoop` 内核 + Boss 流式/KF/mall 场景壳，`LlmClientService.chatWithToolsStream` 统一门面；修复 Boss 缺 reasoning_content 回填（thinking 模型 400）与埋点缺口）；编排双源确认为 seed upsert 模式并记录约定（api CLAUDE.md）。评估结论：KF 管线家族为骨架、ConversationEngine/ToolRegistry/AgentProfile 为正确分层。
  - **⏸ 显式延期：pi 底座评估**——触发条件：① Phase 3 群聊销售接入时需要 `beforeToolCall` 级权限闸门（写操作工具 + human-in-the-loop）；② Loom 侧 pi 积累出可直接复用的适配经验。当前三场景全只读工具 + 白名单，pi 增量价值未过门槛。
  - **⏸ 不做：工具注册表合一（2026-10-13 拍板）**——保持三实例（agent-runtime / KF / mall）+ `conversation/tools` 共享工厂现状。工具复用已由共享工厂解决（`self-service-read.tools` KF/mall 双端一份定义）；三实例的实例隔离承载能力红线（mall 物理无 create_package_order）。合并需域标签 + `allow=null` 语义反转，当前规模下收益不成比例。触发条件：工具涨至数十个、跨域复用变频繁（如 admin 工具进 KF 管线）时按「AgentToolDef 域标签 + toToolSpecs(scope, allow)」方案重评。
  - **⏸ 不做：KfPipelineInterpreter 独立泛化（2026-10-13 拍板）**——现状是 KF 接待语义的解释器（11 步全 KF、依赖 8 个 KF 服务、单消费者），位置诚实；通道无关层已由 ConversationEngine 承担（KF+mall 双消费者）。搬 agent-pipeline 会与 WechatKfModule 循环依赖。触发条件：Phase 3 群聊销售接入且需可配置编排——届时通用步骤（toolCall/knowledgeRetrieve/branch）沉淀为引擎核心 + 通道步骤注册制，引擎落 agent-pipeline（配置+引擎合一）。

## 已出池（完成后移除，留档索引）

- ~~M6 任务引擎~~ → 已排期为 Phase 2.5 最高优先（2026-09-24，MVP 闭环终点）→ **已落地（09-24）**，见 ROADMAP Phase 2.5
- ~~Phase 3 #4 朋友圈辅助~~ → **已提前落地（2026-09-30，Phase 3 首项）**，见 ROADMAP「六、Phase 3 规划」；一期范围：MomentDraft + moment_post 场景 AI 生成 3 版文案 + 人工下发 add_moment_task（成员企微客户端确认发表）；二期候选：视频/链接附件、客户标签圈选（external_contact_list）、成员级确认跟踪
- ~~2 人设化动态欢迎语~~ → **已落地（09-29）**，见 ROADMAP 台账：通道改为企微官方 `send_welcome_msg`（原「KF 自动发送」在无 KF 会话主场景不可行且与 PRD N3 ③ 红线冲突）+ LLM 实时生成 + 统一 AI 配置中心 `AgentProfile`（kf_reception/welcome_msg 两场景，KF 人设轻量迁入）
