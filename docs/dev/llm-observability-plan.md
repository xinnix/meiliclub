# LLM 可观测与成本核算方案（llm-observability-plan）

> 状态：**已批准并落地**（2026-10-12；本期 P0+P0.5+P1，P2 告警暂缓。实施 delta 见文末「拍板与实施记录」）
> 关联：`docs/ROADMAP.md`（进度台账）、`docs/dev/system-spec.md`（系统设计规范）
> 问题提出：AI 调用多处、运行不透明 → 无法针对性调优、成本难以评估

---

## 1. 问题定义

系统内 AI 调用存在「三无法」：

1. **无法观察**：调用点散落在 11+ 个服务，无任何运行记录（耗时 / token / 失败 / 降级链）。
2. **无法调优**：`AgentProfile` 配置中心已收敛（12 场景 × 模型/温度/thinking/工具白名单/loop 预算），
   但「该调哪个场景、往哪个方向调」没有任何数据支撑——调优是盲调。
3. **无法计价**：无 token 记账 → 无场景级/模型级成本归因 → 无法做成本预算与涨价回收判断。

---

## 2. 现状盘点（已审计，2026-10 代码基线）

### 2.1 LLM 通路（3 条）

| #   | 通路                           | 实现位置                                                       | 调用方式                                             | usage 采集                                                          | 落库/日志 |
| --- | ------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------- | --------- |
| 1   | **LlmClientService**（单源）   | `apps/api/src/shared/services/llm-client.service.ts`           | `chat` / `chatJson` / `chatWithTools` / `chatStream` | ❌ 响应 `usage` 未解析即丢弃                                        | ❌        |
| 2   | **agent-loop**（boss_insight） | `apps/api/src/modules/agent-runtime/services/agent-loop.ts`    | 独立 fetch，流式 tools 多轮（每轮 1 次请求）         | ✅ 已解析（`stream_options.include_usage`），仅回传前端 `done` 事件 | ❌        |
| 3   | **Embedding**（知识库向量）    | `apps/api/src/modules/knowledge/services/embedding.service.ts` | 独立 `/embeddings`，批量                             | ❌                                                                  | ❌        |

### 2.2 LlmClientService 16 处调用点（场景归属）

| 模块             | 调用文件                     | 方法                         | 场景 key（可归因） | 备注                      |
| ---------------- | ---------------------------- | ---------------------------- | ------------------ | ------------------------- |
| wechat-kf        | kf-intent.service            | chatJson                     | `kf_intent`        | 短 prompt 快模型          |
| wechat-kf        | kf-query-fix.service         | chatJson                     | `kf_query_fix`     |                           |
| wechat-kf        | kf-agent.service ×2          | chatWithTools                | `kf_reception`     | 工具循环 + 降级链         |
| wechat-kf        | sales-llm.service            | chatJson                     | `kf_reception`     |                           |
| wechat-kf        | kf-escalation-router.service | chatJson                     | `kf_handoff`       |                           |
| wecom            | welcome-message.service      | chat                         | `welcome_msg`      |                           |
| sidebar          | copilot-llm.service ×3       | chatJson / chatStream / chat | `copilot_copy`     | 含 2 处内部分类调用       |
| moment           | moment-llm.service           | chatJson                     | `moment_post`      | 裸场景，非 LlmConfig 可关 |
| customer-profile | customer-profile.service     | chatJson                     | `customer_profile` | 45s/3000 tokens 大调用    |
| assistant        | mall-agent.service ×2        | chatWithTools                | `mall_assistant`   |                           |
| assistant        | mall-llm-kernel.service      | chatJson                     | `mall_assistant`   |                           |
| agent-trigger    | agent-trigger-runner.service | chat                         | （无场景）         | 周期性任务，成本大头候选  |
| agent-runtime    | boss-agent.service           | agent-loop 多轮              | `boss_insight`     | 每轮 1 请求，轮数成本乘数 |

> 注：`copilot-llm` 的 classifyIntent / generateUserTags 是内部分类调用（非场景消费），
> 同样被记账，便于评估「是否值得保留 / 换更便宜模型」。

### 2.3 现状结论

- **采集点天然集中**：90% 请求已收敛到 `LlmClientService`，埋点成本低（agent-loop / embedding 为 2 个补充点）。
- **调优入口已存在**：`AgentProfile` × 12 场景 + `LlmConfig` + `AgentResolver` 覆盖链。**缺的是依据数据**。
- **无任何隐私日志先例**：客服会话内容不应落库；记账只落 token/耗时/错误，不落 prompt 全文。

---

## 3. 方案设计

### 3.0 总思路

```
调用点(16+loop+embedding) → 统一埋点(单源拦截) → LlmCallLog 落库(buffered 异步)
                                          ↓
              dashboard.getLlmUsage 聚合 + admin「AI 用量」看板
                                          ↓
                 调优闭环：场景数据 → 跳 AgentProfile 直改 → 次日见效
                 成本闭环：单价表 × token → 成本归因 → 预算告警(企微)
```

**产品定位**：本方案不新增调优手段，而是给已有 `AgentProfile` 配置中心配「仪表盘 + 记账本 + 告警」。

### 3.1 P0 — 采集层（地基，先行）

#### ① 埋点（三个单源点，业务服务零侵入）

- **LlmClientService**：`complete()`（chat/chatJson 共用）、`chatWithTools()`、`chatStream()` 三处统一埋点。
  - 非流式：从响应 `usage` 直接取 `prompt_tokens` / `completion_tokens`（当前代码没解析，补上）。
  - 流式：加 `stream_options: { include_usage: true }`（与 agent-loop 同款）；provider 不支持时用
    prompt/出参字符数估算兜底。
  - 失败/超时/空响应：`status=error|timeout` + 错误摘要，**换入参重试/降级链语义不变，仍需继续 throw**。
- **agent-loop.ts**：`streamOnce` 已解析 usage，收口到同一埋点，附带 `turns`（轮次）。
- **EmbeddingService.embed()**：按 input 字符数 × 系数估算 token（`usage` 各 provider 形态不一，估算即可）。

#### ② 数据实体 `LlmCallLog`（新迁移）

```
model LlmCallLog {
  id              String   @id @default(cuid())
  traceId         String   // 一次业务动作内多次调用的关联键（如 KF 工具循环）
  parentTraceId   String?  // KF 降级链 / agent-loop 多轮父子关系
  sceneKey        String?  // AgentProfileSceneKey（16 键枚举，空 = 内部分类调用。不建 FK，枚举值域在 shared）
  callType        String   // chat | chatJson | chatWithTools | chatStream | agentLoop | embedding
  model           String
  endpoint        String?  // 主机（global / llm_config 来源在 trace 层记录）
  status          String   // success | error | timeout | aborted | degraded
  inputTokens     Int?
  outputTokens    Int?
  promptChars     Int?     // 无 usage 时的估算兜底
  completionChars Int?
  latencyMs       Int?
  errorClass      String?
  errorMsg        String?  // 截 200 字
  temperature     Float?
  maxTokens       Int?
  thinkingEnabled Boolean?
  turns           Int?     // agentLoop / 工具循环轮数
  refType         String?  // session | contact | order | moment | task | adminUser ...
  refId           String?  // 业务引用（可在明细页跳回业务对象）
  props           Json?    // 场景自定义（如意图路由结果、降级原因）
  createdAt       DateTime @default(now())
  @@index([sceneKey, createdAt])
  @@index([createdAt])
  @@index([status, createdAt])
  @@map("llm_call_logs")
}
```

#### ③ 写入管线 `LlmTraceService`

- **buffered queue**：内存缓冲，`setImmediate`/500ms 批量 flush（≤50 条），双缓冲防重。
- **写入失败只 warn 不 throw**：trace 是附属设施，绝不阻断业务链路（对齐 welcome fire-and-forget 先例）。
- **采样**：`LLM_TRACE_SAMPLE_RATE`（默认 1 = 全量；故障/超时/降级恒记录，不因采样丢错误）。
- **保留**：`@Cron` 每日清理 30 天前明细（对齐既有 Cron 模式）。

#### ④ 场景标注（唯一需要动调用点的部分）

- `LlmChatParams` / `LlmChatJsonParams` / `LlmChatStreamParams` / `LlmChatWithToolsParams`
  加可选 `trace?: { sceneKey, refType?, refId?, traceId? }`。
- 16 个调用点逐个标注场景 + 业务引用（大部分调用点上下文里已有 sessionId/contactId/orderId，顺手带出）。
- 不做则退化为「按模块推断场景」，可接受但不推荐（KF 三场景同模块无法区分）。

### 3.2 P0.5 — 成本模型

1. **单价表**：推荐挂在 `LlmConfig` 上（`inputPricePer1M` / `outputPricePer1M` 可选 + 全局 settings 兜底键）。
   理由：`LlmConfig` 是「连接实体」＝厂商实体，DeepSeek / Qwen / 豆包价格差一个数量级，
   全局单键无法区分多接入场景。全局兜底 `LLM_INPUT_PRICE_PER_1M` / `LLM_OUTPUT_PRICE_PER_1M`。
2. **成本公式**：`cost = Σ(input/1e6 × pIn + output/1e6 × pOut)`。
   无 token 时按 chars×系数估算。精度接受 ±10%（embedding/流式为估算），用于归因而非计费。
3. **聚合端点**：`dashboard.getLlmUsage`（复用 dashboard 模块聚合先例）：
   按天/场景/模型维度 → 调用量 / token / 成本 / P50·P95 延迟 / 失败率 / 降级率 / 模型构成。

### 3.3 P1 — 管理端「AI 用量」看板（Refine）

- **总览卡**：今日/近 7 日/近 30 日 调用数、成本、输入/输出 token、失败率、P95 延迟、TOP 烧钱场景。
- **场景维度表**（闭环主入口）：每场景 调用量 / 成本 / 延迟 / 失败率 / 降级率 / 模型构成；
  行内「去调优」按钮 → 跳转 `AgentProfile` 编辑页（已有 AI 配置页）。
- **模型维度表**：每模型 token / 成本 / 调用量 → 暴露「某场景绑错贵模型」「thinking 默认开烧 completion token」。
- **趋势图**：成本与调用量按日（dashboard 图表先例复用）。
- **明细列表**：近 30 天，按场景/状态/模型筛选；行展开看 latency / 错误摘要 / 业务引用（跳回会话/客户）。

> 菜单/权限：`menu:llmusage`（借用 `setting:read` 权限语义，或独立 resource 按先例扩充 seed）。

### 3.4 P2 — 行动层（告警 + 建议）

1. **成本告警**：`LLM_DAILY_COST_BUDGET`（日预算，元）；超阈值 → 企微应用消息通知
   （复用 `WecomApiService.sendMessage` 既有通道，对齐升级专员通知先例）。
2. **失败率告警**：某场景失败率 > 阈值且调用量 > 最低样本 → 通知。
3. **调优建议（文本，不自动改配置）**：对 TOP 烧钱/高延迟场景输出可执行建议
   （例：`kf_intent` 短 prompt → 绑便宜快模型；`customer_profile` 思维护耗 → 关 thinking 或缩 maxTokens；
   `kf_reception` 工具循环 3 轮是轮数成本乘数 → 收紧 loopParams）。
4. **与三期的 AgentRun 审计边界**：`AgentRun` 记「触发器一次执行」（粗粒度动作审计），
   `LlmCallLog` 记「一次 LLM 请求」（细粒度 token 记账）。正交不重叠，不重复建设。

---

## 4. 设计不变式

1. **采集点只在 3 个单源**：`LlmClientService` / `agent-loop.ts` / `embedding.service.ts`，业务服务零侵入
   （除 16 处 trace 参数标注）。
2. **落库失败不 throw、不重试**：trace 附属设施，永远不阻断业务。
3. **不落 prompt/出参全文**：账本只记 token/耗时/错误摘要；出参可选截 200 字（默认关）。
4. **埋点不改变现状行为**：返回内容逐字节不变、抛错时机不变、超时/重试/降级链零改动
   （单测铁律：加 trace 前后 golden 输出一致）。
5. **采样永不丢错误**：error/timeout/degraded 恒记录。
6. **成本精度定位**：归因/预算/趋势用，不做对外计费。

---

## 5. 实施顺序与工作量（估）

| 阶段 | 内容                                                           | 工作量   | 验收                                               |
| ---- | -------------------------------------------------------------- | -------- | -------------------------------------------------- |
| P0   | schema + 迁移 + `LlmTraceService` + 三单源埋点 + 16 调用点标注 | 1.5–2 天 | 埋点后 api 全量单测绿（golden 不变）+ 强造错误落库 |
| P0.5 | 单价表 + `dashboard.getLlmUsage` 聚合                          | 0.5–1 天 | 场景/模型维度数字与手工 SQL 核对一致               |
| P1   | admin「AI 用量」看板（总览/场景/模型/趋势/明细）               | 1–1.5 天 | 管理端 E2E：看板渲染 + 场景跳转配置页              |
| P2   | 成本/失败率告警 + 建议文案                                     | 0.5–1 天 | 超预算触发企微通知实测                             |

合计约 4–5.5 人日。建议 P0+P0.5 先行（地基），看板数据说话后再决定 P1/P2 优先级。

---

## 6. 待拍板点（用户决策）

1. **记录粒度**：默认全量采样（单商家级别请求量完全无压力）？还是先开 `LLM_TRACE_SAMPLE_RATE` 灰度？
2. **明细保留期**：默认 30 天滚动清理，够吗（报表需要更长则改 90 天 + Cron 归档）？
3. **是否落出参片段**：默认不落（隐私优先）；如需「AI 回复质量复盘」再开截断开关。
4. **单价模型挂载**：`LlmConfig` 上挂（多厂商支持） vs 全局两个键（最简）？
5. **P2 告警通道**：复用企微应用消息通知（需 WX_WORK_SECRET + agentId 已配）是否满足？
6. **看板入口与权限**：独立菜单 `menu:llmusage` vs 并入现有「AI 配置」页 Tab？

---

## 7. 拍板与实施记录（2026-10-12）

### 7.1 六个待拍板点的结论

| #   | 待拍板点    | 结论                                                                            |
| --- | ----------- | ------------------------------------------------------------------------------- |
| 1   | 采样粒度    | **全量**（`LLM_TRACE_SAMPLE_RATE` 默认 1）；error/timeout/degraded 恒记录不采样 |
| 2   | 明细保留期  | **30 天**滚动清理（05:40 cron，错开 04:30 画像 cron）                           |
| 3   | 是否落出参  | **不落**（隐私红线维持）；promptChars/completionChars 恒记录可回溯校准估算      |
| 4   | 单价挂载    | **挂 LlmConfig**（inputPricePer1M/outputPricePer1M 可选）+ 全局兜底键           |
| 5   | P2 告警通道 | 企微应用消息（本期未做，方案不变）                                              |
| 6   | 看板入口    | **独立菜单「AI 用量」**（AdminLayout `ai` 分组，权限 menu:llmusage）            |

### 7.2 实施相对本方案的修正（评审后定稿）

1. **删 `parentTraceId`**：traceId + createdAt 排序可还原调用序列；降级语义由 `trace.degradedFrom → status=DEGRADED` 承载
2. **加写时 `day` 列**（UTC+8 日桶字符串）：按天聚合退化为纯 Prisma groupBy，免 $queryRaw 与服务器时区耦合
3. **`llmConfigId` 由 AgentResolver 内部填充**（ResolvedAgentLlm 出口带上），不经上游透传；本方案的 `endpoint` 字段删除（价格归因走 llmConfigId）
4. **降级标注零调用点改动**：SalesLlmContext/GenerationContext 加可选 trace，ConversationEngine 工具循环落回分支自动注入 degradedFrom
5. **status/callType 用 Prisma enum**（照 AgentRunStatus 先例，非 String）；sceneKey/refType 保持 String
6. **聚合走纯函数** `llm-usage-agg.ts`（照 overview-agg 先例）+ 独立 `llmUsage` router（permissionProcedure），非 dashboard.getLlmUsage——权限独立收敛
7. **笔误更正**：场景枚举实际 12 键（非 16）；generateUserTags 已升级为 customer_profile 不存在；调用点实为 14 文件约 18 处
8. **顺带修复 agent-loop usage 逐轮覆盖 bug**：多轮时 done 事件的 usage 原来只有最后一轮，改累加后为全轮总和（前端展示口径变化：数值变大是修复不是回归）

### 7.3 落地验证（2026-10-12）

- vitest 516 全绿（含 golden 不变断言、trace 缓冲/采样/retention、聚合成本与透视 spec）
- 真实调用 E2E：pipeline_assistant（DeepSeek deepseek-flash）→ 落库 1149/701 tokens、5170ms → `llmUsage.getOverview/getLogs` 与 psql GROUP BY 逐数一致
- 浏览器 E2E：看板总览/场景表「去调优」深链直达编辑 Modal/调用明细 Drawer，截图存 screenshots/
