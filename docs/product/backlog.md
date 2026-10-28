# Backlog — 已确认待做任务池

> **文档定位**：承接 ROADMAP 之外的任务明细——「已确认要做、尚未排期/进行」的 epic 级任务。
> 规则：新想法过 vision 红线（vision §1）与六元组后进本池；排期后由 ROADMAP 阶段承载；完成后回写 ROADMAP 并从本池移除。
> 引用规范：本池只写「做什么/为什么/来源」，功能规格引用 PRD 编号。

## Phase 2.5 · MVP 缺口包（来源：mvp.md 五步骤 + vision §25，2026-09-24 确认）

| #   | 任务                                           | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 来源                      |
| --- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | 公域订单库导入 + 订单号/手机号核销领积分       | **已落地（2026-10-13）**，抖音 Excel 导入 + 订单号核销，见 ROADMAP 台账；TMALL 平台/抖店 API 拉单预留                                                                                                                                                                                                                                                                                                                                                                                                                                          | mvp.md 步骤 1             |
| 3   | 记忆库雏形 + 关系摘要卡                        | **部分落地（2026-10-09 画像段落化：`Contact.profileSummary` 一段话画像 + 事件驱动节流 + Cron 兜底，覆盖数据基础）**；剩余：偏好/禁忌结构化写入（含来源与置信度）+ 侧边栏「关系摘要卡」展示（对齐 vision §8：标签不是记忆）                                                                                                                                                                                                                                                                                                                     | mvp.md 步骤 3 / vision §8 |
| 4   | ~~采纳率统计报表~~ **✅ 已落地（2026-10-24）** | 工作台采纳率卡 + /copilot 策略分布已有（早前）；本期补齐：`dashboard.getCopilotAnalytics` 端点（JS 透视汇总/按日趋势/按销售细分/按策略，`copilot-analytics-agg.ts` 纯函数 + 单测）+ admin「采纳率报表」页（`/copilot-analytics`，经营洞察组，权限 `menu:copilotanalytics`，recharts 趋势图）。**口径拍板（2026-10-24）：动作口径**——分母 = SendEvent 动作总数（发送+复制），出强采纳率 + 复制占比两口径；mvp.md 原始分母「生成建议总数」因生成动作不落库而不可得，**精确口径挂「生成事件落库」后续项**（见 prd-implementation-status.md C 层） | mvp.md 北极星             |
| 6   | ~~领域可配置包~~                               | **已落地（2026-10-14，缺口包⑥）**，见 ROADMAP 台账当日条目：INDUSTRY_CONTEXT/INDUSTRY_KEY 平台参数 + Prompt 分层注入 4 场景 + 知识库页三件套 Markdown 导入；首个真实行业包为 FDE 交付物非代码。原方案：prompt 分层拼装（`INDUSTRY_CONTEXT`）+ 知识库 Markdown 三件套导入 + `INDUSTRY_KEY`                                                                                                                                                                                                                                                      | vision §25 / PRD D11      |
| 7   | 商家提货核销 API（兑换卡/礼品单）              | 线下提货场景：订单号/券 token 原子核销 → COMPLETED；与取消路径协同；方案细节见 09-23 讨论                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Phase 2.5 M5 剩余         |

**手机号 AES-256 列级加密——显式后置（2026-10-14 评估拍板）**：全仓盘点 `User.phone` 是唯一真实明文 PII（现网量小），`Contact.phone` 无写入点为空列，`Address.phone` 为快递面单/微信发货上报功能性字段不宜加密；加密代价 = 3 处模糊搜索改精确 hash 匹配。**触发条件（满足其一即启动）**：① 落地「订单号+手机号后 4 位防冒领」时（同一次迁移+回填+查询改造打包）；② 接入第二条公域渠道或 ExternalOrder 开始存明文手机号；③ 商家合规审计硬要求。备用基线：phone 存密文 + `phone_hash` SHA-256 等值列、`PHONE_ENCRYPTION_KEY` 走 .env 强要求不降级、`common/crypto/phone-crypto.service.ts` 收口读写、回填脚本、展示统一脱敏。

## Phase 3 · 扩展（来源：原 Phase 3 规划，排序待定）

| #   | 任务                     | 说明                                                                                                                                                                                                                                                                     |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 会话存档调研（头号）     | 付费会话存档 + 双告知合规 + 员工授权；记忆库/意图引擎的核心数据源（vision 升级项）                                                                                                                                                                                       |
| 2   | 群聊销售                 | 企微客户联系 API 新集成面；@提及触发 AI；前置权限与合规调研                                                                                                                                                                                                              |
| 3   | 定时推送                 | `PushTask` + 调度 + 限速发送 + admin 页；依赖 unionid 定向                                                                                                                                                                                                               |
| 5   | 对话质检                 | ConversationSession 加 qc 字段；夜间 LLM-as-judge 抽检 + admin 质检页                                                                                                                                                                                                    |
| 6   | 销售漏斗聚合             | LandingPageView → Session → sendPaymentCard → Order PAID 漏斗图（埋点已落地）                                                                                                                                                                                            |
| 7   | EscalationQueue + 队列页 | PRD 遗留；~~PENDING 订单超时关单（expireAt 已埋）~~ **✅ 关单已落地（2026-10-25）**：`OrderExpiryService` 通用关单 Cron（换购段含回补 + 普通单段 KF_SESSION/MINIAPP 白名单，微信预检 + CAS + `trade.order_cancelled` 事件，见 ROADMAP 台账）；剩余：队列页、会话超时提醒 |
| 8   | 发货履约物流展示         | 小程序订单物流状态；第三方物流跟踪再评估                                                                                                                                                                                                                                 |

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

## AI 内容助手（计划外新增轨道，2026-10-19 调研拍板）

> **来源**：用户发起「知识库加图片/视频 → 用客户记忆 + 知识库上下文生产小红书/抖音物料 → 通过员工账号发送 → 抽象成任务」，要求先调研形成方案并判断价值。
> **价值判断**：**值得做，但要换叙事**——不做「小红书/抖音代发平台」，做「AI 内容助手」：把知识库 + 客户记忆变成**可发物料**，喂给企微朋友圈这条唯一官方可用的员工号通道；公域只做「物料包导出 + 人工发布」。
> **通道事实（2026-10-19 核实官方文档）**：企微 `add_moment_task` 是唯一官方可用的员工号内容通道（附件三选一：图≤9 / 视频 1 条 ≤30s·≤10MB·MP4 / 链接 1；成员手动确认发表）；抖音代发 `video.create.bind` 仅网站应用 + 仅「政务媒体/企业服务」场景 + 明文禁止营销感与同质化内容；小红书 `write_notes` 仍「规划中」未开放；视频号无发布 API。
> **红线结论**：① 朋友圈达及员工全部客户，**本质是广播式触达**，不得用「公开内容非定向触达」豁免红线 3——`ContactMemory.AUTHORIZATION`（可联系时段/频率上限）至今零消费点，本期必须补闸门；② 指标只能用「内容采纳率」（对齐北极星），产出量/曝光量类只作运营观察（红线 10）；③ **公域物料一律禁止注入 `ContactMemory`**（§2.2「跨平台滥用数据」），按 channel 硬隔离；④ AI 生成内容标识沿用 mall 助手既有口径，落到下发链校验。
> **六元组**（vision §23）：实体 = `ContentAsset`（素材）/ `ContentTask`（内容生产作业）；事件 = 上传/生成/下发/导出（复用既有 `Event` 表，不新增类型）；触发 = 本期仅 admin 手动（**不加发送类触发**）；动作 = 生成文案 → 合成图片 → 过合规闸门 → 下发朋友圈 / 导出物料包；权限 = `content:read/create/update/delete/publish`；指标 = 内容采纳率。
> **范围外声明**：公域内容（小红书/抖音）不在 vision §14 六运营环节内，属**计划外轨道扩张**，须按 2026-09-21 landing 官网先例显式立项；本期只做「产出物料 + 人工发布」，**不承诺自动发布**。

| #   | 任务                                                                  | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | ~~**P1 素材库**~~ **✅ 已落地（2026-10-20）**                         | 见 [ROADMAP「P1 素材库已落地」](../ROADMAP.md)。原方案：`ContentAsset` 模型 + 迁移；`upload.service.ts` 放行 video + `assets/{type}` 目录；`KnowledgeNode.assetIds` 及消费点（admin 关联 + `formatForPrompt` 附「关联素材」行）；`FILE_URL_FIELDS` 白名单登记；admin 素材库页。落地区别：URL 字段命名 `assetUrl`（裸 `url` 进白名单会污染全仓 url key）；上传走服务端中转（校验必须服务端生效，OSS 直传可绕过）                                             |
| 2   | ~~**P2 内容任务 + 文案生产 + 分发闸门**~~ **✅ 已落地（2026-10-20）** | 见 [ROADMAP「P2 内容任务已落地」](../ROADMAP.md)。落地区别：朋友圈下发未直调 `moment-publish.service.ts`，改为只建 `MomentDraft` 草稿 + `syncDistribution` 拉模式同步（moment→content 零耦合，下发仍走 moment 页既有人工链路）；`AUTHORIZATION` 闸门落为商家级群体化参数（`CONTENT_MOMENT_GATE_ENABLED` 默认关 + 频率/时段窗），非按个体成员校验；合规校验拆 `KfComplianceService.checkWords`（纯词表）供内容产物复用，命中不丢产物（FAILED + output 留存） |
| 2.5 | ~~**P2.5 发表回执 + 互动数据**~~ **✅ 已落地（2026-10-21）**          | 见 [ROADMAP「P2.5 发表回执 + 互动数据已落地」](../ROADMAP.md)。`get_moment_task` 成员发表回执（10 分钟节流轮询 + cursor 分页）+ `get_moment_comments` 互动数据（6h 节流）；admin「朋友圈内容」页回执/互动列 + 内容任务抽屉采纳率卡片；**北极星采纳率分子数据源补齐**；互动接口按官方文档须携带发表成员 userid（缺失会被企微误报 60011 no privilege，当日实测定位并修复，非权限问题）。顺带补齐 AI 选题卡片点击建任务（原仅展示需复制粘贴）                  |
| 3   | **P3 图片合成 + 物料包导出**                                          | 轮播图/海报 HTML 模板 + **admin 前端渲染**（`modern-screenshot`/`html-to-image`，零服务端依赖；阿里云 IMM/OSS 图片处理不擅长富排版模板合成）；ZIP 导出（前端 `jszip`）/ 一键复制；OSS `x-oss-process` 后处理                                                                                                                                                                                                                                                |
| 4   | **P4 后续（未排期）**                                                 | 朋友圈**视频**附件（30s/≤10MB，企微官方支持，代码只差 `uploadMomentAttachment` 泛化出 video 分支）+ 视频切片（阿里云 IMM：转码/截帧/拼接/字幕提取/高光时刻，按量计费）；朋友圈**链接**附件引流小程序；`AgentTrigger` 新增 `GENERATE_CONTENT` 动作（只产任务不发消息）                                                                                                                                                                                       |

**明确不做（含理由）**：抖音/小红书/视频号**自动发布**（通道门槛 + 规范禁营销内容；CDP 路径违反平台协议、封号风险由商家承担、产品无法承诺）；CDP 直驱创作者后台；企微群发 `add_msg_template`（~~PRD §2.2 排除项 #1 + 红线 5/10~~；2026-10-23 边界更新：**本轨道仍不做**，计划性群发已在 PRD F11 独立立项——收敛形态=任务创建+成员企微确认）；把媒体塞进 `KnowledgeNode`（概念错位，vision §4.2 Knowledge = 检索能力层）；`AgentTrigger` 新增发送类动作（破 P1 红线）；复用/改名 `CopilotTask`/`MomentDraft`（客户维度 vs 已上线执行记录，新建更安全）；「生成即下发」（破 P1）；视频切片/转码（本期用户未选）；多租户。

**待拍板**：~~① `ContentTask` 新建并关联 vs 泛化 `MomentDraft`~~（2026-10-20 拍板：**新建并关联**，零回归）；~~② 图片合成渲染位置~~（拍板：**admin 前端**）；~~③ 朋友圈是否受 `AUTHORIZATION` 频率闸门约束~~（拍板：**是，默认宽松 + 可关**）。

## KOC 培育（vision §15 场景 5，2026-10-24 调研挂账，未排期）

> **来源**：用户发起「把用户变成 KOC 怎么实现」——vision §15 场景 5（触发=高质量反馈，动作=邀请试用/鼓励发布）自愿景立稿一直是空转占位，系统内零实现；要求先成方案、后期处理。
> **方案文档**：[`docs/dev/koc-nurture-plan.md`](../dev/koc-nurture-plan.md)（五环现状盘点 / 六元组 / 红线逐项自查 / 分阶段路径 / 待拍板决策点，2026-10-24 已过事实核查）。**排期时功能规格须进 PRD（F 编号），先拍板方案文档 §7 的四个决策点**。
> **红线结论**：触达只有一条范式——触发→CopilotTask→销售人工执行（AgentTrigger 发送类动作硬红线 + Consent/Touch V2 未建 + 「事件→发送」不建直通路径的结构裁决）；不做自动触达/自动发券/站外抓取/拉群裂变；不新增触发器动作（避开触发动作注册表缓做重访扳机）。
> **六元组**（vision §23，草案详见方案文档 §4）：实体 = `KocContribution` 新表 + Contact.tags `KOC候选`/`KOC` 标签；事件 = `conversation.feedback_positive` + `koc.contribution_submitted`（event-catalog 扩类型免迁移）；触发 = 新 LLM 场景 `feedback_quality` 判定 → 判定服务内联建任务（照 KF_ESCALATION 先例）；动作 = 邀请试用（侧边栏定向发 0 元兑换卡）/ 鼓励发布（晒单入口 + 积分 reasonCode `KOC_POST`）；权限 = 复用 `copilottask`/`contacttag`/`contact` 既有权限点，不新增权限面；指标 = KOC 产出 + 口碑转化（口径随 PRD 定稿）。

| #   | 任务                         | 说明                                                                                                                                                                                                                                                                                                     | 来源             |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| A   | 识别与标记（零 DB 迁移）     | LLM 场景 `feedback_quality` 反馈质量判定 + 事件 `conversation.feedback_positive` + Contact.tags `KOC候选` 打标（qualityScore 低于阈值只落事件不打标不建任务）+ settings-catalog koc 组；顺手修事件双写 routeIntent/aiIntentLevel 预留未填；可选：朋友圈互动接信号（按 external_userid 过滤排除内部成员） | 方案文档 Phase A |
| B   | 培育任务闭环（一次枚举迁移） | `CopilotTaskType` + `KOC_NURTURE`（sourceType `KOC_FEEDBACK`，sourceId=eventId 幂等）→ 侧边栏「待跟进」派归属销售，payload 带判定依据（vision §9 可解释）；执行 = 定向发卡（试用钩子）或晒单邀请话术；同客户冷却期（建议 30 天）防过度商业化                                                             | 方案文档 Phase B |
| C   | 产出回收（一次新表迁移）     | `KocContribution` 表 + 小程序晒单反馈表单（人工登记档可先行，指标即可成立）+ 积分 reasonCode `KOC_POST`（DB 列 String 免迁移，幂等键防重）+ admin 看板（KOC 产出/池水位，口径见方案文档 §9）                                                                                                             | 方案文档 Phase C |
| D   | 状态机与归因升级（勿提前）   | 「推荐者」生命周期态（LifecycleState system-spec 已定义、届时先入池）+ 用户级邀请归因（与「老客推荐」vision §14 第 6 环合并设计）+ KOC 等级轴；前置依赖 Consent/Touch V2 概念基建                                                                                                                        | 方案文档 Phase D |

## 专属顾问分配 + 加粉组件升级：公共列表 → 分配式「联系我」插件 + KF 知会模式（2026-10-26 提出；**2026-10-27 Phase 0 + Phase A + Phase B 已落地，Phase C 与真机验证挂账**）

> **落地状态**：Phase 0（KF 知会模式，`b19419c`）/ Phase A（分配与粘性）/ Phase B（联系我插件）均已完成，台账见 `docs/ROADMAP.md`「专属顾问分配 + 「联系我」插件已落地」条目。**插件门控 `ADVISOR_PLUGIN_ENABLED` 默认关，线上仍走二维码**，需过真机 V1-V7 再开。
> **剩余挂账**：① 真机验证 V1-V7（核心 = V2 回调 `State` 是否回传 `ap_xxx`）；② Phase C（unionid 反推归属 / 三指标看板 / KF 候选链收敛到 ASSIGNED）；③ 小程序管理后台手动添加插件 `wx104a1a20c3f81ec2`（免审核）；④ admin 强制改派端点已就绪但 UI 仅收回无改派入口。

> **来源**：① 用户反馈——核销页顾问卡点开是裸二维码图片（`uni.previewImage` 长按识别），体验不如企微官方「联系我」小程序插件（`<cell plugid={config_id}>` 点击直接拉起添加流程）；② 用户提出「顾问应该有分配逻辑，不应该一次展示所有顾问」——现状 `GET /employees` 无身份全量返回、核销页 `.find(e=>e.qrUrl)` 恒取首位（sort 全 0 时永远同一个人），且 `Contact.ownerEmployeeId` 只在加好友**之后**才由回调写入，加好友前系统无「这个客户归谁」的记录；③ 用户提出「转到专属顾问时不需要在客服对话里转人工——AI 说一句已通知顾问、稍后联系，继续保持 AI 服务」。
> **方案文档**：[`docs/dev/advisor-assignment-plan.md`](../dev/advisor-assignment-plan.md)（现状盘点 / 负载最少优先分配 / 粘性 + 限次换人 / `AdvisorAssignment` 模型 / 插件双模投递 / 归因三路兜底 / **KF 转人工分流知会模式 §3.6** / 红线自查 / Phase 0+A-C / 真机清单 V1-V7 / 11 条实施坑，2026-10-26 已过官方文档核实 + 代码基线评审修正五点：scene=1 幂等形态、负载口径对齐 utm、枚举收敛、匿名升级并发边角、state 前缀定死）。**排期时功能规格须进 PRD（F12 分配 / F12.1 插件），先拍板方案文档 §7 剩余决策点**。
> **已拍板**（2026-10-26）：交付=先出方案文档；分配策略=**负载最少优先**（activeAssignments + 0.5×近30天新增好友，同分轮询，可设承接上限）；粘性=**长期粘性 + 用户限次换人**（3 次/30 天，顾问停用自动重分配）；转人工=**按目标分流**——有归属顾问走知会模式（不转接待、AI 继续服务、派单通知顾问），DEFAULT/POOL 与合规拦截仍真转接待，售后强制真转为可配置项默认关（`KF_AFTERSALE_TRANSFER`）；知会模式（Phase 0，零迁移）先行、候选链收敛（Phase C）随后。
> **关键前置**：插件 plugid 需要「在小程序中联系」型 config*id（`add_contact_way` **scene=1**）；现有活码全为 scene=2 二维码型 → 需 API 侧加 scene=1 变体 + Employee 关联字段（一次 DB 迁移）+ 小程序 manifest 引插件（ID `wx104a1a20c3f81ec2`，免审核，需小程序管理后台手动添加）。**官方文档补充三坑**：`scene=1` 不返回 `qr_code` → `LiveCode.qrUrl` 非空字段须放开可空；`resolveForMember` 按 state 前缀查活码，scene=1 须独立前缀（建议 `ap*`）否则串到 scene=2 活码；插件**仅支持微信小程序环境**（企微宿主不支持）→ 二维码兜底不可删。
**归因坑（必须真机验证）**：社区实测 scene=2 config_id 走插件弹层添加，`add_external_contact`事件 **state 为空** →`utm_source`归因丢失；scene=1 路径是否带 state 未知。**坑未验证前不得替换现有二维码链路**（长按识别是归因可靠的兜底，插件做增强不做唯一入口）。方案另设 unionid 反推归属作第二路兜底（分配记录让归因不再单靠 state）。
**分期**：Phase 0 KF 知会模式（零迁移，用现有`ownerEmployeeId`，先缓解转接待体验问题）→ Phase A 分配与粘性（零企微依赖，投递仍用现有二维码，先解决「分给谁」）→ Phase B 插件事（`ADVISOR_PLUGIN_ENABLED` 默认关，过真机 V1-V7 再开，解决「怎么加」）→ Phase C unionid 兜底 + 指标 + KF 候选链收敛（知会分流扩展到 ASSIGNED）。

## 企微配置面收敛:KF 账号/接待人员/标签字典等集成(2026-10-27 评估挂账,未排期)

> **来源**:用户反馈「很多配置要在管理后台与企微后台反复配置」,希望评估哪些企微后台功能可集成进自有后台、统一使用入口。
> **方案文档**:[`docs/dev/wecom-config-consolidation.md`](../dev/wecom-config-consolidation.md)(三档矩阵:已集成盘点 / 可集成 P1-P3 / 无 API 必须留企微六类 + 互斥提醒 + P1 包概要,2026-10-27 已过代码勘察)。**排期时先拍方案文档 §6 四个决策点,P1 包端点参数以官方文档逐项核对**。
> **红线结论**:与 vision 红线 1/9 同向(配置面收敛=大脑在自有后台的落实);纯配置管理面,不新增触达路径,不触红线 3。
> **关键事实**:凭据零新增(KF/SIDEBAR secret 现成);KF 账号页现只读(`kf/account/list`);企微原生标签字典完全未封装且 PRD F8 的 `add_corp_tag` 兜底未实现(自动打标签链路缺口);`del_follow_user` 回调被忽略(离职客户悬空)。

| #   | 任务                               | 说明                                                                                                                                                          | 来源              |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| P1  | KF 账号 + 接待人员管理 + 标签字典  | `kf/account/{add,upd,del}`、`kf/servicer/{add,del,upd}`、`externalcontact/*_corp_tag`;KfAccountListPage 改 CRUD + 标签字典页;补活码自动标签 add_corp_tag 兜底 | 方案文档 §四      |
| P2  | 离职继承/客户分配 + 客户群基础管理 | `transfer_customer`/`get_unassigned_list`/`transfer_result`/`groupchat/transfer` + `groupchat/{list,get,add}`                                                 | 方案文档 §三 B 档 |
| P3  | 通讯录写(成员创建/编辑/禁用)       | `user/{create,update,delete}`;低频可选                                                                                                                        | 方案文档 §三 B 档 |

## KF 入站多媒体处理:回执 + 资产化 + 理解接续(2026-10-26 提出并拍板,未排期)

> **来源**：用户反馈「客服对语音和图片视频都没有反馈，这是不合理的」——媒体消息经 `extractContent` 落库 `{"media_id"}` 后即终结：防抖入队只放行 text（kf.service.ts:243-251）、无任何回复、对 LLM 完全不可见（历史加载 `type:'TEXT'` 硬过滤）；连带盘点 4 个潜伏 bug（媒体静默推高 turnCount 逼近转人工阈值 / `{"media_id"}` 垃圾串喂画像记忆引擎 / 侧边栏最近会话裸 JSON / admin 会话页 IMAGE 裂图）。
> **方案文档**：[`docs/dev/kf-media-handling-plan.md`](../dev/kf-media-handling-plan.md)（三级管线 L1 回执/L2 资产化/L3 理解接续 + 三态批次判定 + describeKfMessage 单源五端 + 成本公式与双配额熔断 + §13 九项对抗评审缺陷修正 + §14 spike 清单，2026-10-26 三角度独立方案+逐案对抗评审综合定稿）。**排期时功能规格须进 PRD（建议 F1.1）**。
> **红线结论**：KF 被动接待自动反馈属 N3② 白名单，不触 vision 十条红线；理解全部异步、任何理解层失败不击穿「ACK 已发出」；content 永不覆写（PRD F1「消息全量入库」审计承诺）；顾客入站媒体不混入 ContentAsset（F10 概念规则）；mall 通道本期不动、设计不排异（字段通道无关，mall loadHistory 同构放宽挂 P2）。
> **已拍板**（2026-10-26）：回执层默认开（`KF_MEDIA_REPLY_ENABLED=true`，零模型成本，关=现状逐字节一致）；ASR/VLM 按推荐（ASR spike 后定：腾讯云一句话→DashScope Paraformer→OpenAI 兼容端点；VLM=qwen3-vl-plus via DashScope compatible-mode，LlmConfig 一行接入）；视频/文件一期仅回执+落盘（ffmpeg 不引入）；客户媒体公开 URL 访问模型接受、OSS 私有读挂 P2。
> **关键前置**：① 等在途 advisor-assignment Phase 0（约 754 行未提交：kf.service.ts / settings-catalog kf 组 / escalation-router / sidebar 共文件）提交后 rebase；② 动工前 5 项真机 spike（media/get 60020 可信 IP 行为、amr 直传 ASR、qwen3-vl json_object、sync_msg file 是否带 file_name、send_msg msgid 回捞幂等形态）。
> **分期**：P0 回执层（零迁移零模型，1-2 天：入队放宽 + 三态批次判定 + 分类型 ACK + 混合批占位注入 + 画像/事件流去污）→ Spike（半天级）→ P1 资产化+理解（一次迁移 3 列+2 枚举值，3-5 天：media/get+转存 + KfMediaUnderstandService CAS/计费去重/双配额 + ASR/VLM + 补发 + admin/sidebar 真渲染）→ P2 挂账（视频抽帧 / amr 转码可播 / 补扫 Cron / mall 对齐 / OSS 私有读）。

## 待决策 · 架构归一（2026-10-13 提出，当日晚 Phase 1/2 已落地）

- **Agent 运行时归一**：当前 weSale 内部三套 agent 运行时并存（Boss Agent 自研 loop / KF 管线解释器 AgentPipeline / 商城 ConversationEngine），Loom 脚手架又落地了第四套（三层架构：pi 底座 + YML 编排，ADR-005）。四者概念同名不同形（AgentRun/工具注册表/配置模型各异）。需决策：weSale 是否收敛、以哪套为基座、何时收敛。影响缺口包⑥（领域可配置包）与 Phase 3 意图引擎的实现落点。
  - **✅ 已收敛部分（2026-10-13）**：loop 三合一（`runToolLoop` 内核 + Boss 流式/KF/mall 场景壳，`LlmClientService.chatWithToolsStream` 统一门面；修复 Boss 缺 reasoning_content 回填（thinking 模型 400）与埋点缺口）；编排双源确认为 seed upsert 模式并记录约定（api CLAUDE.md）。评估结论：KF 管线家族为骨架、ConversationEngine/ToolRegistry/AgentProfile 为正确分层。
  - **⏸ 显式延期：pi 底座评估**——触发条件：① Phase 3 群聊销售接入时需要 `beforeToolCall` 级权限闸门（写操作工具 + human-in-the-loop）；② Loom 侧 pi 积累出可直接复用的适配经验。当前三场景全只读工具 + 白名单，pi 增量价值未过门槛。
  - **⏸ 不做：工具注册表合一（2026-10-13 拍板）**——保持三实例（agent-runtime / KF / mall）+ `conversation/tools` 共享工厂现状。工具复用已由共享工厂解决（`self-service-read.tools` KF/mall 双端一份定义）；三实例的实例隔离承载能力红线（mall 物理无 create_package_order）。合并需域标签 + `allow=null` 语义反转，当前规模下收益不成比例。触发条件：工具涨至数十个、跨域复用变频繁（如 admin 工具进 KF 管线）时按「AgentToolDef 域标签 + toToolSpecs(scope, allow)」方案重评。
  - **⏸ 不做：KfPipelineInterpreter 独立泛化（2026-10-13 拍板）**——现状是 KF 接待语义的解释器（11 步全 KF、依赖 8 个 KF 服务、单消费者），位置诚实；通道无关层已由 ConversationEngine 承担（KF+mall 双消费者）。搬 agent-pipeline 会与 WechatKfModule 循环依赖。触发条件：Phase 3 群聊销售接入且需可配置编排——届时通用步骤（toolCall/knowledgeRetrieve/branch）沉淀为引擎核心 + 通道步骤注册制，引擎落 agent-pipeline（配置+引擎合一）。

## 已出池（完成后移除，留档索引）

- ~~采纳率统计报表（MVP 缺口包 #4）~~ → **已落地（2026-10-24）**，动作口径（分母=SendEvent 动作总数），详见缺口包表格 #4 行；精确口径（生成落库）另挂

- ~~统一事件流 Event（V2 概念基建 #1）~~ → **已落地（2026-10-14）**，见 ROADMAP 台账当日条目：只追加 `events` 表 + `EVENT_CATALOG`（shared SSOT）+ 四源 best-effort 双写 + 进程内订阅；首个消费者 AgentTrigger `ON_EVENT`（事件驱动触发，动作白名单/P1 红线不变）。事件字典与类型清单见 `docs/dev/system-spec.md` §2.3
- ~~积分+微额支付换购~~ → **已落地（2026-10-14，缺口包⑤）**，见 ROADMAP 台账当日条目：`Gift.cashPriceFen` 换购单走既有 prepay 链路 + 超时关单 Cron + 退款回调补偿编排
- ~~M6 任务引擎~~ → 已排期为 Phase 2.5 最高优先（2026-09-24，MVP 闭环终点）→ **已落地（09-24）**，见 ROADMAP Phase 2.5
- ~~Phase 3 #4 朋友圈辅助~~ → **已提前落地（2026-09-30，Phase 3 首项）**，见 ROADMAP「六、Phase 3 规划」；一期范围：MomentDraft + moment_post 场景 AI 生成 3 版文案 + 人工下发 add_moment_task（成员企微客户端确认发表）；二期候选：视频/链接附件、客户标签圈选（external_contact_list）、成员级确认跟踪
- ~~2 人设化动态欢迎语~~ → **已落地（09-29）**，见 ROADMAP 台账：通道改为企微官方 `send_welcome_msg`（原「KF 自动发送」在无 KF 会话主场景不可行且与 PRD N3 ③ 红线冲突）+ LLM 实时生成 + 统一 AI 配置中心 `AgentProfile`（kf_reception/welcome_msg 两场景，KF 人设轻量迁入）
