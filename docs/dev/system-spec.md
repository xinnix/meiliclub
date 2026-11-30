# 系统设计规范（System Spec）

> **文档定位**：本文件承接 vision.md 的工程设计规范层——数据模型、事件字典、技术集成、非功能需求与验收基准。
> 方向/红线/能力蓝图见 [`vision.md`](../product/vision.md)（§0-5、§8-17）；v1 功能规格见 [`prd.md`](../product/prd.md)。
> **概念分层**见 [`vision.md`](../product/vision.md) §4（触达 / 认知 / 执行 / 横向底座四层模型与 §4.3 演进方向）。
> 变更频率：随实现演化；不承载方向性决策。

## 一、数据模型（核心实体）

> 按 vision §4.1 分层：Identity / Consent / Event / Memory / Intent 属**认知层**；Agent / Trigger / Task / Message 属**执行层**；Order / Product 属**履约**；User 为 OneID 载体。

| 实体          | 关键字段                                                                                                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| User          | user_id, one_id, status, created_at                                                                                                                                                                                                           |
| Identity      | identity_id, user_id, type, value, source, verified                                                                                                                                                                                           |
| Consent       | consent_id, user_id, scope, status, granted_at, expires_at, revocable                                                                                                                                                                         |
| Event         | event_id, user_id, source, type, payload, timestamp, session_id——已实现统一事件流 `events` 表（2026-10-14，见 §2.3）                                                                                                                          |
| Memory        | memory_id, user_id, type, key, value, confidence, source_event, editable, updated_at                                                                                                                                                          |
| Intent        | intent_id, user_id, type, confidence, evidence, expires_at                                                                                                                                                                                    |
| Agent         | agent_id, role, permissions, model, tools, audit_required                                                                                                                                                                                     |
| AgentPipeline | scene_key（v1=kf_reception）, steps Json（封闭步骤集+结构不变式）, version, enabled——已实现（2026-10-10，KF 接待管线）                                                                                                                        |
| AgentRun      | trigger_id, event_id（事件驱动触发溯源 + (trigger_id,event_id) 唯一索引去重，2026-10-14）, action, status, started_at, finished_at, duration_ms, output Json, error——只读执行审计（2026-10-12）                                               |
| Trigger       | trigger_id, event_condition, state_condition, action, priority——现行实现 AgentTrigger：action 白名单枚举 GENERATE_TASK/PROFILE_REFRESH/SUMMARY_REPORT + 受限 schedule（含 ON_EVENT 事件驱动，2026-10-14）+ CAS 抢占；事件触发已接入统一事件流 |
| Task          | task_id, trigger_id, agent_id, status, action, audit_log                                                                                                                                                                                      |
| Message       | message_id, channel, user_id, content, source, consent_ref                                                                                                                                                                                    |
| Conversation  | conversation_id, user_id, advisor_id, channel, archived——现行实现 ConversationSession 已双通道（`channel WECHAT_KF                                                                                                                            | MINIAPP`，mall 侧 contactId 可空、userId/anonId/contextRef 归属，2026-10-12） |
| Order/Product | order_id, user_id, product_id, sku, category, purchased_at                                                                                                                                                                                    |
| Advisor       | advisor_id, name, team, clients, permissions                                                                                                                                                                                                  |

**补充实体（vision §4.3 概念基建，未实现）**：

| 实体           | 关键字段                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| LifecycleState | user_id, state, entered_at, exit_condition, trigger_event——用户生命周期状态及迁移（vision §13）                                           |
| Touch          | touch_id, user_id, channel, content_ref, consent_ref, intent_ref, scheduled_at, sent_at, status——触达须过授权/频率/状态闸门（vision §12） |

## 二、事件字典（通用 + 行业示例）

> **已实现（2026-10-14，统一事件流 backlog V2 #1）**：四源（ConversationMessage / LandingPageView / Order 状态 / SendEvent）收敛为只追加 `events` 表 + 进程内订阅（`@nestjs/event-emitter`，频道 `event.received`）。类型目录 SSOT 在 `@meiliclub/shared` `EVENT_CATALOG`（点分式 type → category → payload zod），避免每加一个行业事件就一次 migration（vision §25）。写入红线：`EventService.emit` best-effort 永不抛出；`occurredAt`（业务时间）与 `createdAt`（入库时间）分离；`dedupeKey` 防重放。AgentTrigger `schedule=ON_EVENT` 为首个消费者（事件到达即评估，动作白名单不变）。

### 2.1 通用事件类别

- 身份：扫码、注册、绑定、授权
- 行为：浏览、搜索、收藏、加购、停留、返回、比价
- 交易：下单、支付、退款、售后
- 对话：咨询、顾虑、反馈、投诉、沉默
- 周期：消耗临近、生日、会员节点、换季
- 风险：过敏、投诉、负面评价、退换

### 2.2 化妆品示例

| 事件                   | 意图解读             |
| ---------------------- | -------------------- |
| 填写肤质测试           | 主动暴露条件，高价值 |
| 搜索“敏感肌”“孕妇可用” | 安全顾虑             |
| 反复切换色号 ≥3 次     | 决策犹豫             |
| AR 试妆未加购          | 强体验信号，需辅助   |
| 加购 30 分钟未付       | 价格或顾虑           |
| 企微问“含酒精吗”       | 成分咨询             |
| 提到“过敏”“刺痛”       | 售后风险，人工优先   |
| 主动发使用反馈         | KOC 培育信号         |

### 2.3 已落库事件类型（v1，2026-10-24 与 `EVENT_CATALOG` 对齐）

> 类型目录 SSOT 是 `infra/shared/src/event-catalog.ts`（本表为其只读镜像，加类型改目录即可，本表随后补）。

| type                          | category     | source 默认 | 触发点                                                                              |
| ----------------------------- | ------------ | ----------- | ----------------------------------------------------------------------------------- |
| conversation.message_received | conversation | kf          | KF sync 落库后（origin=客户）                                                       |
| conversation.message_sent     | conversation | kf          | KF sync 落库后（origin=接待人员）                                                   |
| trade.order_created           | trade        | mall        | createOrder / createMiniappOrder 事务后                                             |
| trade.order_paid              | trade        | mall        | 支付回调幂等转换成功后                                                              |
| trade.order_refunded          | trade        | mall        | 退款回调幂等转换成功后                                                              |
| trade.order_cancelled         | trade        | mall        | 换购单超时关单                                                                      |
| trade.external_order_redeemed | trade        | mall        | 公域订单（抖店）核销积分成功后（external-order.service）                            |
| lifecycle.friend_added        | lifecycle    | wecom       | 企微加好友回调（活码归因/欢迎语入口，dedupeKey 按日桶防 5s 重试双计，次日重加不拦） |
| touch.message_sent            | touch        | copilot     | 侧边栏 SendEvent 上报（人工确认后）                                                 |
| behavior.page_viewed          | behavior     | landing     | 落地页埋点（匿名，sessionId 串联）                                                  |

注：identity/risk 类尚未产生实际事件（身份融合/风险事件 V2+）；lifecycle 已有 friend_added。

## 三、技术集成

- 企微：会话存档、MCP/CLI、侧边栏、消息、客户联系
- 小程序：埋点 SDK、订阅消息、会员、订单
- 抖音订单：合规导入，包裹卡/客服消息/短信模板
- CRM/CDP：OneID、订单、售后
- Agent：模型、工具、权限、审计
- 数据层：事件流、记忆库、向量/结构化混合存储
- 可观测：日志、指标、追踪、告警

## 四、非功能需求

- 性能：事件采集秒级，触达决策分钟级。
- 安全：最小权限、加密、脱敏、审计。
- 合规：可导出、可删除、可撤回。
- 可解释：每个意图、记忆、动作有来源。
- 可回滚：Agent 动作可撤销。
- 可扩展：行业包、多品牌、多租户。

## 五、验收基准（示例）

- OneID 绑定率 ≥ 目标值。
- 用户可查看/修改/删除记忆。
- 无授权不可触达。
- 每次触达有授权依据和审计。
- Agent 动作可解释、可回滚。
- 售后风险 100% 人工优先。
- 优惠券不是默认触达内容。
- 顾问侧边栏展示关系摘要，不是标签墙。
- 核心指标看板包含记忆完整度、授权续期率、信任 NPS。

---

> 行业差异不进本文件：行业事件/字段扩展走领域包配置（见 vision.md §25 领域可配置）。
