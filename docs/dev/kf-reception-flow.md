# 微信客服（KF）接待全链路流程

> 依据 2026-10-15 代码取证 + 同日真机实测整理。核心代码：
> `apps/api/src/modules/wechat-kf/services/`（kf.service / kf-reply-actions / kf-escalation-router）
> 与 `apps/api/src/modules/conversation/services/`（conversation-engine / kf-intent / kf-compliance）。

## 1. 通道总览与消息漏斗

微信客服消息的唯一入口是企微回调，本地不主动拉取（除回调触发的游标循环）：

```
顾客发消息（微信客服）
  → 企微回调 kf_msg_or_event（携带 Token + open_kfid）
  → parseKfCallback 解析
  → handleCallbackAndSync（Redis 分布式锁 kf:sync:{openKfId}，30s TTL，防同账号并发同步）
    → 循环 sync_msg 拉批次（每批 ≤1000，has_more 继续，空批也推进 cursor）
      → batchPersistMessages（单事务）
      → 事件流打点 / OneID unionid 归并 / 客户画像更新（均 fire-and-forget，不阻断同步）
      → 顾客文本/媒体消息 → Redis 防抖队列 → executeAutoReply（AI 接待主链路；
        媒体消息 P0 起入队仅作触发信号，批次构成由 executeAutoReply 从 DB 圈定，
        受 KF_MEDIA_REPLY_ENABLED 开关，见 kf-media-handling-plan.md）
      → session_status_change 事件 → 接待人台账校准（best-effort）
      → enter_session 事件 → 欢迎语补发（best-effort）
```

`batchPersistMessages`（kf.service.ts）单事务完成：

1. upsert Contact（openId 唯一键）
2. upsert ConversationSession（`sessionKey = {openKfId}:{externalUserId}`，一人一行）
   - 超过 `KF_SESSION_TTL_MINUTES`（默认 720min）未活跃 → 重置为新一轮：state=GREETING、intentLevel=UNKNOWN、turnCount=0、resetAt=now、**sessionRound+1**（管理端区分同一访客多次进线）
3. createMany Message + skipDuplicates（kfMsgId 唯一索引幂等，游标重放不重复入库）
4. 按实际插入的客户消息数 increment turnCount
5. 更新 kfSyncCursor

## 2. 企微 service_state 状态机（外部硬约束）

| 值  | 含义               | 本系统行为                                           |
| --- | ------------------ | ---------------------------------------------------- |
| 0   | 未受理             | trans(1) 转智能助手后开始 AI 接待                    |
| 1   | 智能助手（AI）接待 | 正常 send_msg 回复                                   |
| 2   | 待接入池（排队）   | send_msg 被拒；排队超阈值 → 回收回 AI                |
| 3   | 人工接待           | send_msg 被拒；人工空闲超阈值 → 回收回 AI            |
| 4   | 已结束             | 所有操作报 95013；顾客下条消息自动开新会话（回到 0） |

实测确认的企微侧硬约束（2026-10-15，排查转人工链路时逐条验证）：

| 约束                                         | 说明                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `msg_code` 仅在会话**初次**变更为 2/3 时返回 | trans 响应字段名是 `msg_code`（不是 `code`）；它是 send_msg_on_event 的凭证              |
| state=2/3/4 下普通 send_msg 被拒             | errcode 95018 `session status invalid`——排队中/人工接待中/已结束都不能直接发文本         |
| send_msg_on_event **仅支持 text**            | 图片消息无此通道 → 转接后发二维码图片必然 95018（见 §9 已知问题）                        |
| 2→1 状态转换不允许                           | errcode 95016 `not allow transition state`（回收 trans(1) 在排队态被拒 → 降级 trans(4)） |
| 已结束会话上任何 trans 报 95013              | `conversation end`；结束是终态，只能等顾客下条消息开新会话                               |
| welcome_code 20 秒有效                       | enter_session 事件自带，走 send_msg_on_event 不受 48h 交互窗口限制                       |

## 3. 主流程图（AI 接待）

```mermaid
flowchart TD
    A[顾客在微信客服发消息] --> B[企微回调 kf_msg_or_event]
    B --> C["handleCallbackAndSync<br/>Redis 锁 kf:sync:{openKfId}"]
    C --> D[循环 sync_msg 拉批次]
    D --> E["batchPersistMessages 单事务<br/>Contact/Session upsert + Message 幂等入库<br/>TTL 过期 → 新一轮 sessionRound+1"]
    E --> F[事件流打点 / OneID 归并 / 画像更新<br/>fire-and-forget]
    E --> G{顾客文本消息?}
    G -- 否 --> H[欢迎语扫描 / 接待人台账校准]
    G -- 是 --> I["Redis 防抖队列 kf:debounce:{sessionKey}<br/>KF_DEBOUNCE_MS 默认 3s，连发合并"]
    I --> J[executeAutoReply]
    J --> K[getKfServiceState<br/>best-effort 回写 kfServiceState]
    K -- "3 人工接待" --> L{人工空闲 ≥ 阈值?}
    L -- 否 --> M[跳过自动回复，不打扰人工]
    L -- 是 --> N[回收链路 §5]
    K -- "2 排队中" --> O{排队 ≥ 阈值?}
    O -- 否 --> M
    O -- 是 --> N
    K -- "0 未受理（或 4 已结束——顾客消息已自动开新会话）" --> P[trans 1 转智能助手<br/>失败不阻断回复]
    N -- 回收成功 --> Q[加载会话+客户画像<br/>最近 20 条 TEXT 历史<br/>traceId 用量归因]
    P --> Q
    K -- "1 AI 接待" --> Q
    Q --> R{KF_PIPELINE_ENABLED?}
    R -- "true 且管线存在" --> S[管线编排 tryRun<br/>启动后异常不落回]
    S -- 已处理 --> Z[结束]
    S -- 未接管 --> T
    R -- false --> T["前置意图路由 classify<br/>任何失败降级 CONSULT"]
    T --> U{intent}
    U -- OFF_TOPIC --> V[固定话术短路<br/>会话状态/轮次不动]
    U -- "SALES 且命中商品" --> W[产品卡短路 replyWithProductCard]
    U -- 其他 --> X["engine.execute 通道无关内核<br/>知识检索 → 工具循环 → 单次生成 → 固定兜底（三级降级）<br/>→ 状态机校验 → 合规判定"]
    X --> Y{turn 结果}
    Y -- "kind=escalate" --> ESC[转人工链路 §4]
    Y -- kind=product_card --> W
    Y -- kind=off_topic --> V
    Y -- reply --> AA{escalateToHuman<br/>或合规拦截?}
    AA -- 是 --> ESC
    AA -- 否 --> AB["sendText 回复（参考来源先合入正文）<br/>白名单 URL ≤2，每条标题一行 + URL 一行"]
    AB --> AD{轮次 ≥ KF_ESCALATE_TURN_THRESHOLD 默认 20?}
    AD -- 是 --> AE[二维码引导（单轮幂等）]
    AD -- 否 --> AF
    AE --> AF["建单发卡：工具调用过 create_package_order → 按结果发小程序订单卡<br/>否则 sendPaymentLink → 兜底发卡"]
    AF --> AG[AI 回复落库 + 会话状态更新<br/>newState=CONVERTED 时联系人置 CONVERTED]
```

要点：

- **防抖合并**：同一访客连发多条消息只触发一次 AI 回复（定时器重置式），消息内容已全部入库，LLM 从历史读取完整语境。Redis 不可用时降级为逐条立即回复。
- **管线接管**（`KF_PIPELINE_ENABLED=true`）：`pipelineInterpreter.tryRun('kf_reception')` 返回 true 即整轮已处理（含发送与落库）；**run 启动后异常不落回硬编码路径**——管线已产生发送副作用，重放会重复回复。仅「加载/解析失败」（尚无副作用）才落回。
- **三级降级链**（conversation-engine，协议保留区硬编码）：工具循环 → 单次生成 → 固定兜底，任何一层失败不向上传播。
- **合规拦截**（当前 `KF_COMPLIANCE_ENABLED=false` 关闭）：engine 第 5 步子串匹配词表，命中 → reply 替换为兜底话术 + complianceBlocked=true，走转人工收敛（与 escalateToHuman 同语义：链接卡/订单卡全跳过）。
- **意图识别**（`KF_INTENT_ROUTING_ENABLED=false` 可关）：LLM 分类失败/超时/解析失败一律降级 `CONSULT` 走全流程生成，不炸接待。

## 4. 转人工与交接链路

触发点收敛到 `escalateAndReply`（kf-reply-actions.service.ts）：

- 前置意图路由 `kind=escalate`（AFTERSALE / UNKNOWN 等）
- 生成层 `turn.escalateToHuman`（LLM 判断需要人工）
- 合规拦截 `turn.complianceBlocked`
- 三者互斥收敛：转人工后直接 return，不再发参考链接/订单卡

```mermaid
flowchart TD
    A[escalateAndReply] --> B[transferToHuman 智能选人]
    B --> C["候选链（按序）<br/>L1 归属销售 isActive<br/>L2 技能标签匹配意图关键词<br/>L4 默认配置人 WX_WORK_CONTACT_CARD_USERID"]
    C --> D{候选正在接待?<br/>getKfServicerList status=1<br/>列表拉取失败→盲转首个}
    D -- 是 --> E["trans 3 指定顾问<br/>成功 → msg_code"]
    D -- 否/空列表 --> F["trans 2 待接入池（POOL 回落）"]
    E -- 失败 --> F
    F --> G[transCode]
    E --> G
    G -- 有 code --> H["sendMsgOnEvent 转接话术<br/>（state 2/3 下唯一文本通道）"]
    G -- 无 code（转接失败） --> I[sendText 降级 best-effort]
    H --> J[二维码引导 maybeSendContactCard<br/>⚠ 已知：state 2/3 下图片消息被拒 95018]
    I --> J
    J --> K["落库（含 escalationReason）<br/>会话置 ESCALATED<br/>指定人转接成功才写 servicerUserId"]
    K --> L[联系人 status=ESCALATED]
    L --> M["dispatchHandoff（fire-and-forget）"]
    M --> N["LLM 交接摘要（kf_handoff 场景）<br/>maxTokens 1024 + extractLeadingJsonObject 清洗<br/>失败降级无摘要"]
    N --> O["ESCALATION 任务派单给目标顾问<br/>幂等键 = sessionId:resetAt（新轮可再派）"]
    O --> P{指定人转接成功?}
    P -- 是 --> Q[企微应用消息通知顾问<br/>模板含诉求摘要，可配]
    P -- "否（POOL）" --> R[任务无主，全员可见]
```

要点：

- **trans(3) 失败自动降级 trans(2)**（待接入池），转接本身不再失败时也继续发回复话术——转接与话术互不阻断。
- **转接话术必须凭 `msg_code` 走 send_msg_on_event**：转接完成后 service_state=2/3，普通 send_msg 必被 95018 拒。无 code（转接也失败，state 仍是 1）才降级 sendText。
- **交接摘要**：输入 = 最近对话 + 客户标签 + profileSummary + 意向度/路由意图/升级原因；输出五字段 JSON（customerDemand/aiAnswered/emotion/keyMemory/suggestedAction）。LLM 输出夹带说明文字或截断时由 `extractLeadingJsonObject` 清洗兜底。
- **派单幂等**：`sourceType='KF_ESCALATION'`、`sourceId=sessionId:resetAt.getTime()`；会话 TTL 过期开启新轮后可再次生成交接任务。

## 5. 回收链路（人工空闲 / 排队超时）

**消息驱动，无独立 Cron**：只有顾客再发消息触发 `executeAutoReply` 时才检查回收。顾客不发消息 → 不会自动回收（企微侧会话保持原状）。

```mermaid
flowchart TD
    A["顾客发消息触发 executeAutoReply<br/>（消息驱动，无独立 Cron）"] --> B{service_state}
    B -- "3 人工接待" --> C["锚点 = 最近一条人工侧消息<br/>（servicerUserId 非空 OR origin=SERVICER）<br/>单查询取时间最新"]
    B -- "2 排队中（fromQueue）" --> D["同左；本地无任何 SERVICER 锚点时<br/>兜底锚点 = 本轮首条顾客消息<br/>（企微侧直接入池、本地无转接话术）"]
    C --> E{"idle ≥ KF_HUMAN_IDLE_RECLAIM_MINUTES?<br/>（0 = 功能关闭）"}
    D --> E
    E -- 否 --> F[保持人工/排队，跳过自动回复]
    E -- 是 --> G["trans 1 切回 AI"]
    G -- 成功 --> H["发送回收提示语（KF_RECLAIM_REPLY 可配）<br/>落库审计 internalNote=human_idle_reclaim<br/>会话 ESCALATED→GREETING、servicerUserId=null<br/>联系人 status=ACTIVE"]
    G -- "被拒（95016，排队态 2→1 不允许）" --> I[降级 trans 4 结束会话]
    I -- 成功 --> J["回收成功但**不发提示语不落库**<br/>（state=4 下发送必 95018，无意义）<br/>顾客下条消息自动开新会话回到 AI"]
    I -- 失败 --> K[保持人工/排队，状态不动]
```

要点：

- **锚点单查询**：`servicerUserId 非空 OR origin=SERVICER` 两类信号一条 SQL 取 `sendTime desc` 最新——修复过「旧指定人名片压住新转接话术导致刚转接即误回收」的 bug（2026-10-15 实测）。
- **两种结局日志语义不同**：trans(1) 成功 = 「已切回 AI 接待」；trans(4) 兜底 = 「会话已在企微侧结束，等顾客下条消息开启新会话」。trans(4) 路径不发提示语、不落库审计。
- **提示语与落库只在 trans(1) 成功时执行**；双 trans 都失败 → 什么都不动，保守保持人工。
- 回收成功后继续走下方 AI 接待流程（同一条顾客消息得到 AI 回复）。

## 6. 欢迎语（enter_session 事件）

`syncWelcomeOnEnterSession` 扫描**原始批次**（enter_session 常单独成批，仅事件批次不落库）：

1. `KF_ENTER_WELCOME_ENABLED=false` 可关；同批同访客去重取首条
2. **人工接待中（state=3）跳过**（机器人插话失礼）；状态查询失败按可发处理
3. `KF_ENTER_WELCOME_MODE=session` 时幂等：本轮（resetAt 之后）已发过（哨兵 `internalNote='enter_session_welcome'`）则跳过；默认 every 口径每次进入都发
4. 个性化称呼：已注册用户优先小程序昵称，其次企微昵称；文案以「您好」开头则原地替换，否则昵称前置
5. 发送通道：
   - 有 `welcome_code`（事件自带，20s 有效）→ `send_msg_on_event`，新客户无 48h 交互也能送达
   - 无 code → 预判 48h 内有无客户交互：无则直接跳过（省一次必然失败的调用）；有则 sendText
6. 哨兵落库（幂等依据 + 自然进入后续 LLM 历史），不改会话状态

## 7. 会话生命周期与轮次

| 概念                  | 落点                                                                                                                | 说明                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| sessionKey            | `{openKfId}:{externalUserId}` @unique                                                                               | 一访客一客服账号一行会话，不随企微会话结束而销毁                                            |
| sessionRound          | Int，TTL 过期 +1                                                                                                    | 同一访客多次进线的生命周期编号（管理端「进线」列展示「第 N 次」）                           |
| turnCount             | 客户消息 increment；TTL 过期归零                                                                                    | 本轮客户消息条数（管理端「消息轮数」列），供「超阈值兜底引导企微」判定（默认 20）           |
| resetAt               | TTL 过期时刷新                                                                                                      | 本轮起点；二维码/欢迎语幂等、交接任务幂等键都锚定它                                         |
| state（本地销售阶段） | GREETING → NEEDS_DISCOVERY → PRODUCT_MATCH → OBJECTION_HANDLING → CLOSING → CONVERTED；吸收态 ESCALATED / TIMED_OUT | 每轮由 LLM 输出经状态机白名单校验后写入                                                     |
| kfServiceState        | 企微 service_state 镜像                                                                                             | executeAutoReply 入口 best-effort 回写 + session_status_change 事件校准 + 转接/回收显式写入 |

TTL 过期（默认 720 分钟未活跃）触发：state→GREETING、intentLevel→UNKNOWN、turnCount→0、resetAt=now、sessionRound+1。**企微侧无需任何操作**——顾客回来即获得全新一轮接待（引导机会重新计算）。

## 8. 管理端干预（会话管理页）

| 操作                 | 实现                                                          | 语义                                                                                                          |
| -------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 接手（takeOver）     | trans(3)（不指定接待人）+ 会话置 ESCALATED                    | 管理员接管；失败仅打日志仍置本地状态。此后顾客消息因 state=3 走回收检查（空闲超阈值会被回收回 AI）            |
| 关闭（closeSession） | trans(4) 结束企微侧接待 + 会话置 TIMED_OUT + kfServiceState=4 | **必须 trans(4)**：只在本地置状态的话，企微仍按人工接待处理，列表会永久滞留；关闭后顾客下一条消息回到 AI 接待 |

列表页展示：会话 ID（可复制）、进线（第 N 次）、客服账号、接待状态（企微）、销售阶段、意向度、消息轮数（turnCount）、最后活跃；支持按访客昵称搜索、按状态筛选、外部带参跳转（`?state=ESCALATED`）。

## 9. 情况处理对照表

| #   | 情况                      | 检测点                                            | 处理                                                                                                                                                                                                                                         |
| --- | ------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 新顾客首次进线            | service_state=0                                   | trans(1) → AI 接待 → 意图路由 → 生成回复                                                                                                                                                                                                     |
| 2   | 顾客打开窗口不说话        | enter_session 事件（单独成批）                    | 欢迎语补发（welcome_code 通道），不入库消息                                                                                                                                                                                                  |
| 3   | 顾客连发多条消息          | 防抖队列定时器重置                                | 3s 内合并为一次 AI 回复                                                                                                                                                                                                                      |
| 4   | 闲聊/无关话题             | 意图路由 OFF_TOPIC                                | 固定话术短路，状态/轮次不动                                                                                                                                                                                                                  |
| 5   | 售后/投诉                 | 意图路由 AFTERSALE → escalate                     | 转人工链路 §4                                                                                                                                                                                                                                |
| 6   | LLM 判断解决不了          | turn.escalateToHuman                              | 转人工链路 §4（链接卡/订单卡跳过）                                                                                                                                                                                                           |
| 7   | 合规词命中                | engine 合规判定                                   | reply 替换兜底话术 → 转人工收敛（当前全局关闭）                                                                                                                                                                                              |
| 8   | 意图识别失败              | classify 抛错/解析失败                            | 降级 CONSULT 走全流程，不炸接待                                                                                                                                                                                                              |
| 9   | 生成层三级全失败          | 降级链兜底                                        | 固定兜底话术回复                                                                                                                                                                                                                             |
| 10  | 人工接待中顾客又发消息    | state=3                                           | 回收检查：空闲超阈值→回收回 AI；否则完全静默（不打扰人工）                                                                                                                                                                                   |
| 11  | 排队中顾客发消息          | state=2                                           | 排队回收检查：超阈值无人接→回 AI；否则静默等接单                                                                                                                                                                                             |
| 12  | 排队态回收 trans(1)       | 95016（2→1 不允许）                               | 降级 trans(4) 结束会话，顾客下条消息开新会话                                                                                                                                                                                                 |
| 13  | 会话已结束仍收到操作      | 95013 conversation end                            | 终态；等顾客下条消息自动开新会话（state 4→0→1）                                                                                                                                                                                              |
| 14  | 转接后发图片（二维码）    | 95018（send_msg_on_event 仅 text）                | **已知问题**：二维码引导在转接后必失败（见下方遗留项）                                                                                                                                                                                       |
| 15  | 指定顾问不在线/未接待     | servicer list status≠1                            | POOL 回落 trans(2) 待接入池                                                                                                                                                                                                                  |
| 16  | 指定转接失败              | trans(3) 抛错                                     | 自动降级 trans(2)；话术照发                                                                                                                                                                                                                  |
| 17  | 交接摘要 LLM 输出脏数据   | JSON.parse 失败（截断/尾部垃圾）                  | extractLeadingJsonObject 清洗 + maxTokens 1024；仍失败→无摘要交接（任务照建）                                                                                                                                                                |
| 18  | 目标顾问不在应用可见范围  | 通知发送失败                                      | 静默降级，任务派单不受影响                                                                                                                                                                                                                   |
| 19  | 会话 TTL 过期后顾客回来   | lastActiveAt 超 720min                            | 新一轮：状态/轮次归零，sessionRound+1，引导机会重新计算                                                                                                                                                                                      |
| 20  | 单轮轮次超阈值            | turnCount ≥ 20 且意图未触发转人工                 | 二维码引导兜底（单轮幂等，宁少勿扰）                                                                                                                                                                                                         |
| 21  | 游标重放/重复回调         | kfMsgId 唯一索引 skipDuplicates                   | 消息不重复入库；防抖队列按 sessionKey 合并                                                                                                                                                                                                   |
| 22  | Redis 不可用              | 各使用点 try/catch                                | 同步锁跳过（照常同步）、防抖降级逐条立即回复                                                                                                                                                                                                 |
| 23  | 同一客服账号并发回调      | Redis 分布式锁 kf:sync:{openKfId}                 | 后到者跳过本轮同步（锁占用日志可观测）                                                                                                                                                                                                       |
| 24  | 管理员点「接手」          | takeOver                                          | trans(3) + 本地 ESCALATED；此后受回收规则约束                                                                                                                                                                                                |
| 25  | 管理员点「关闭」          | closeSession                                      | trans(4)（必须）+ TIMED_OUT；顾客下条消息回 AI                                                                                                                                                                                               |
| 26  | 顾客发图片/语音/视频/文件 | P0 多媒体回执（`KF_MEDIA_REPLY_ENABLED`，默认开） | 纯媒体批 → 分类型确认话术（90s 去重窗防连发刷屏，发送成功才落库 `media_ack` 标记）；图文混合批 → 媒体占位注入历史由 AI 正常回复（盲答修复）；state 2/3 不打扰人工；Redis 不可用媒体静默（防无语境幻觉）。详见 `kf-media-handling-plan.md` §4 |

## 10. 配置项清单（管理后台 → 平台参数）

### 企微客服基础

| 键                                                                       | 说明                                                                                                                        |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `WX_WORK_KF_SECRET` / `WX_WORK_KF_TOKEN` / `WX_WORK_KF_ENCODING_AES_KEY` | 企微客服应用凭证与回调加解密（常规留空自动复用主应用 Secret 与回调 Token/EncodingAESKey；仅旧独立版微信客服后台需单独填写） |
| `WX_WORK_KF_OPEN_KFID`                                                   | 默认客服账号                                                                                                                |
| `WX_WORK_KF_ENTRY_URL`                                                   | 客服入口链接                                                                                                                |
| `WX_WORK_CONTACT_CARD_USERID`                                            | 默认接待人（选人链 L4 / POOL 兜底派单可见性）                                                                               |

### 接待行为

| 键                                                        | 默认       | 说明                                               |
| --------------------------------------------------------- | ---------- | -------------------------------------------------- |
| `KF_DEBOUNCE_MS`                                          | 3000       | 防抖窗口，连发合并                                 |
| `KF_SESSION_TTL_MINUTES`                                  | 720        | 会话 TTL，过期开新一轮（sessionRound+1）           |
| `KF_INTENT_ROUTING_ENABLED`                               | 开         | 前置意图路由开关（false 跳过分类直接全流程）       |
| `KF_TOOLS_ENABLED`                                        | 开         | 工具循环开关（false 走单次生成）                   |
| `KF_PIPELINE_ENABLED`                                     | 关         | 管线编排接管（接管后异常不落回）                   |
| `KF_ENTER_WELCOME_ENABLED` / `_MODE` / `_TEXT`            | 开 / every | 欢迎语；mode=session 时按轮幂等                    |
| `KF_ESCALATE_REPLY`                                       | 内置话术   | 转人工提示语                                       |
| `KF_OFF_TOPIC_REPLY` / `KF_PRODUCT_CARD_GUIDE`            | 内置       | 闲聊话术 / 产品卡引导语                            |
| `KF_ESCALATE_TURN_THRESHOLD`                              | 20         | 轮次超阈值二维码引导兜底                           |
| `KF_MEDIA_REPLY_ENABLED`                                  | 开         | 多媒体回执总开关（false = 媒体静默落库）           |
| `KF_MEDIA_ACK_TEXT_IMAGE` / `_VOICE` / `_VIDEO` / `_FILE` | 内置话术   | 分媒体类型回执话术（两层真实性措辞）               |
| `LLM_MAX_HISTORY_MESSAGES`                                | 20         | 注入 LLM 的历史条数（媒体行占名额，占位/转写映射） |

### 回收

| 键                              | 默认 | 说明                                 |
| ------------------------------- | ---- | ------------------------------------ |
| `KF_HUMAN_IDLE_RECLAIM_MINUTES` | 10   | 人工/排队空闲回收阈值；**0 = 关闭**  |
| `KF_RECLAIM_REPLY`              | 内置 | 回收提示语（仅 trans(1) 成功时发送） |

### 合规（当前关闭）

| 键                             | 说明                               |
| ------------------------------ | ---------------------------------- |
| `KF_COMPLIANCE_ENABLED`        | 合规红线总开关（当前 DB 置 false） |
| `KF_COMPLIANCE_BLOCKED_WORDS`  | 拦截词表（子串匹配，注意误杀风险） |
| `KF_COMPLIANCE_FALLBACK_REPLY` | 命中后替换的兜底话术               |

### 转人工通知

| 键                              | 说明                                                          |
| ------------------------------- | ------------------------------------------------------------- |
| `KF_ESCALATION_NOTIFY_ENABLED`  | 企微应用消息通知开关                                          |
| `KF_ESCALATION_NOTIFY_TEMPLATE` | 通知模板，支持 `{{nickname}}` `{{reason}}` `{{summary}}` 占位 |

## 11. 已知限制与观察项

| 项                                  | 状态                               | 说明                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 二维码引导在转接后必 95018          | 已定位，**方案已定（2026-10-26）** | `maybeSendContactCard` 在 trans(2/3) 之后发图片，而 state 2/3 下图片无 send_msg_on_event 通道。**解法**：转人工分流知会模式——有归属顾问时不再转接待（state 保持 0/1，二维码普通通道可达），见 `docs/dev/advisor-assignment-plan.md` §3.6；本缺陷仅剩合规/POOL 真转路径，原「方案 A（二维码挪到转接前）」保留为备选；轮次超阈值场景（state=1）不受影响，正常送达 |
| escalateAndReply 话术发送失败仍落库 | 已记录未修                         | 话术没送达但消息已入库 → 污染 LLM 历史 + 干扰回收锚点判定                                                                                                                                                                                                                                                                                                       |
| 意图识别偶发空 JSON                 | 低危有兜底                         | 分类失败自动降级 CONSULT                                                                                                                                                                                                                                                                                                                                        |
| 欢迎语 msg_send_fail 模式           | 观察项                             | 无 welcome_code 且 48h 无交互时本地预判跳过；仍出现的失败需结合企微后台排查                                                                                                                                                                                                                                                                                     |
| 回收是消息驱动                      | 设计取舍                           | 顾客不发消息则人工会话不会被回收；如需定时兜底可后续加 dispatcher 扫描                                                                                                                                                                                                                                                                                          |
| 合规拦截误杀                        | 关闭原因之一                       | 子串匹配「第一」类词易误杀；开启前需改词表/分词策略                                                                                                                                                                                                                                                                                                             |
