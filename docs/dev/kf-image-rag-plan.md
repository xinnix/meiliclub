# 知识库图片 RAG 与 KF 出站图片回复方案（方案 A：图片知识化）

> 2026-11-09 立项设计。与 [kf-media-handling-plan.md](./kf-media-handling-plan.md)（入站媒体理解）正交互补：那是「客户发来的图看得懂」，这是「AI 主动挑对的图发出去」。
> 状态：**待拍板**（§12 四项决策），拍板后挂 backlog。

## 1. 背景与现状盘点

**诉求**：客服 AI 目前只从知识库检索文本文档回复；希望支持「回复图片」——客户问用法/价格/资质时，直接发对应图片（教程图、价格海报、证书、流程图），比纯文字更直观。

**代码取证——桥已搭一半**：

| #   | 现状                                                                                                                           | 位置                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 1   | `KnowledgeNode.assetIds → ContentAsset` 已打通，检索命中带出素材 URL                                                           | knowledge.service.ts:176                                   |
| 2   | `formatForPrompt` 已把「关联素材: caption URL」注入生成 prompt——LLM 看得见图，但**没有任何动作能把它作为图片消息发出**         | knowledge.service.ts:255                                   |
| 3   | 发图通道现成且生产已验证：`uploadKfTempImage → sendKfMessage(msgtype:'image')`（二维码引导在用，含下载重试/media_id 缓存先例） | kf-reply-actions.service.ts:139-147、kf-api.service.ts:144 |
| 4   | 检索 = 关键词 2-gram(0.6) + 向量余弦(0.4) 融合，EmbeddingService 走 OpenAI 兼容接口（生产 = 千问）                             | knowledge-score.ts                                         |
| 5   | 生成层已有结构化动作契约（`SalesLlmResponse`: sendPaymentLink/references 等），references 有 URL 白名单防编造先例              | infra/shared:2292、kf-agent.service.ts:51                  |

**缺的只有两块**：① 图片怎么被检索到（图片 RAG）；② 生成层怎么决定发图并把图发出去。

**与入站媒体方案（F1.1）的关系**：其 P1 已拍板 VLM = qwen3-vl-plus @ DashScope compatible-mode（base64 data URI 已验证）+ `llm-client.service.ts` content 类型放宽两处（:66/:628，纯编译期）。本方案的打标 VLM 复用同款配置与同一处放宽；若 F1.1 P1 先落地则直接受益，若本方案先行则由本方案承担该放宽（F1.1 随后白拿）。

## 2. 模型选型（全部同平台：阿里云百炼/DashScope）

| 用途                              | 模型                                                                                   | 端点                                                                          | 成本                         | 说明                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| **打标 VLM（主轨核心）**          | qwen3-vl-plus                                                                          | compatible-mode（OpenAI 兼容 chat）                                           | ≈0.002-0.005 元/张（一次性） | 与 F1.1 拍板选型一致；admin 配一条 LlmConfig 挂场景键              |
| **caption 文本向量**              | 复用现有 EMBEDDING\_\*（千问 text-embedding）                                          | 现有 EmbeddingService                                                         | ≈0.0002 元/张（一次性）      | **A 方案精髓：caption 是文本，与知识节点同向量空间，查询侧零改动** |
| **图向量（可选 B 轨，本期不做）** | qwen3-vl-embedding（文图同空间，256-2560 维；备选 tongyi-embedding-vision-flash 更廉） | DashScope **原生**多模态 embedding 端点（非 OpenAI 兼容，需独立协议适配文件） | ≈0.002-0.003 元/张（一次性） | 见 §10                                                             |

结论：**主轨不需要任何新向量模型**——图片经 VLM 转成文本后走现有千问文本 embedding，检索/融合/降级全链路复用。图向量仅在「客户发图找同款」（图搜图）场景才产生不可替代价值，等 F1.1 入站理解上线后再评估（§10）。

### 2.1 成本核算（2026-11-10 官方牌价核定，北京地域）

**建库一次性**：打标吃 1280px 变体（图 ~1000 tok + prompt ~500 tok 进、JSON ~250 tok 出）× qwen3-vl-plus(¥1/¥10 每百万) ≈ **¥0.004/张**（0.002-0.006）；caption 向量化 ~400 tok × text-embedding-v4(¥0.5/M) ≈ ¥0.0002/张。**500 张素材库一次性 ≈ ¥2**；qwen3-vl-plus 与 text-embedding-v4 各有 100 万 token 免费额度（90 天内），首批建库大概率 0 元。日熔断 200 张封顶 ≈ ¥1/天。

**接待侧零增量**：查询向量化现有链路本就每次 embed（不变）；素材轨打分纯内存；发图决策搭现有生成调用的车（prompt 增 ~100 tok ≈ ¥0.0001/轮）；微信 media/upload 免费。**一张图建库付一次钱，此后被检索/发送任意次零成本**——与 F1.1 入站理解（每条客户消息 ¥0.002-0.005，运行时持续）成本结构不同。

来源：[百炼 Multimodal-Embedding API 参考](https://help.aliyun.com/zh/model-studio/multimodal-embedding-api-reference)、[向量化模型总览](https://help.aliyun.com/zh/model-studio/embedding)。

## 3. 总体架构：三层

```
L1 图片知识化（入库异步，一次性成本）
    素材上传/批跑 → VLM 打标（autoCaption JSON）→ 生成发送变体（≤1280px jpeg）
    → caption 文本走现有 EmbeddingService 向量化 → KnowledgeService.invalidate()
L2 检索（现有管线扩展一条素材轨，查询侧零改动）
    retrieve() = 知识节点轨（现状不动） ⊕ 素材轨（keyword+cosine 同款融合，图片命中 ≤2）
    → hits 带可发图素材 id + 发送变体 URL
L3 出站动作（生成层决策 + 既有图片通道投递）
    SalesLlmResponse 新增 sendImageAssetIds（白名单=本轮命中素材）
    → KfReplyActionsService.sendKnowledgeImage：fetch 变体 → uploadKfTempImage → image 消息 → 落库
```

核心原则：

- **检索契约仍是文本**（schema.prisma:1922 注释的设计初衷不被破坏）——图片被「知识化」为 caption 文本进检索，素材引用带出发送
- **打标全异步**——不在上传响应路径做 VLM/变体/embedding；上传立即返回，打标完成前素材不进检索（自然降级，无半成品）
- **发送决策与投递分离**——LLM 只产 `sendImageAssetIds`（受白名单+配额钳制），发送副作用收敛在 KfReplyActionsService（硬编码路径与管线两种编排共享动作语义，该服务存在的目的）

## 4. 数据模型（一次迁移，全部落 ContentAsset，KnowledgeNode 零改动）

```prisma
model ContentAsset {
  // …既有字段全部不动（caption 人工填写语义保留，优先于 autoCaption）…
  captionStatus       String?  @map("caption_status")
  // PENDING / RUNNING / DONE / FAILED / SKIPPED（低置信/不可发送/配额熔断/类型白名单外）
  // null = 打标总闸开启前入库的存量（批跑前不参与检索）
  autoCaption         Json?    @map("auto_caption")
  // VLM 结构化结果：{ title, scene, imageText, description, keywords[], confidence, sendable }
  captionModel        String?  @map("caption_model")   // 重打标对齐用
  captionEmbedding    String?  @db.Text                // JSON float[]，照 KnowledgeNode 范式
  captionEmbeddingModel String? @map("caption_embedding_model")
  sendAssetUrl        String?  @map("send_asset_url")  // 发送变体相对路径（file-url 白名单加此 key）
  sendForbidden       Boolean  @default(false)         // admin 人工禁发（生效 = autoCaption.sendable && !sendForbidden）
}
```

- **不加节点类型、不建图片节点**：图片的可检索化放在素材实体自身，知识库保持「人工策展知识」纯度（与 F1.1「入站媒体不混入 ContentAsset」同一概念分离逻辑反向对齐）。`KnowledgeNodeTypeSchema`、admin 知识页零改动
- `sendAssetUrl` 加入 `FILE_URL_FIELDS` 白名单（命名对齐 assetUrl 系口径），tRPC/REST 出口自动拼 SERVER_URL
- 走 `/db-migrate` → `/sync`；存量不自动回填，由 admin「存量批跑」手动触发（§6）

## 5. 打标管线（KfAssetCaptionService，新建于 content 模块）

### 5.1 触发点（三个，全异步）

1. 素材上传/创建后事务提交 fire-and-forget 直调（**不走事件订阅**——EventReplayService 2 分钟回放必双投递，F1.1 §5.2 同款陷阱）
2. admin「重打标」mutation（单张，人工兜底 FAILED/过时）
3. admin「存量批跑」mutation（照 knowledge rebuildIndex 范式：分批 + 统计返回）

### 5.2 五步流水（单素材）

```
① 读图：assetUrl 是 FileStorageService 本地相对路径 → 直接读文件 base64（无需公网 URL）
② 发送变体先行：sharp 长边≤1280、jpeg q82、目标 ≤500KB（微信图片 2MB 硬限内大裕量）
   → assets/send-variants/{assetId}.jpg → sendAssetUrl
③ VLM 打标吃变体（不吃原图）：1280px 下图片 token 更低更稳定（≈1000 tok/张，成本口径
   见 §2 表），海报类文字 OCR 精度实测够（spike② 顺带验证）；sceneKey=asset_caption_vision
   （AgentProfileSceneKeySchema 20→21 键 + seed upsert create-only 先例）；prompt 输出 JSON
   （spike① 见 §11），硬约束同 F1.1：只描述可见内容、不确定说不确定、禁止推测功效承诺
④ caption 文本（title+scene+imageText+description+keywords 拼装）→ EmbeddingService.embed
⑤ 落库（CAS + 仅空写）→ KnowledgeService.invalidate()
```

confidence < 0.7 或 `sendable=false`（如产品纯外观图，发图不如小程序卡片）→ `captionStatus=SKIPPED`：autoCaption 照存（admin 可见可人工重判），但不进检索轨。

### 5.3 幂等与护栏

- **CAS 抢占**：`updateMany({id, captionStatus ∈ {null,'PENDING'} → 'RUNNING'})` count===1 才继续
- **计费去重**：推理前 SETNX `asset:caption:billed:{assetId}`（TTL 7 天）——防「写回失败重跑再计费」
- **仅空写回填**：autoCaption/captionEmbedding 一律 `where: { xx: null }`（人工 caption 永不覆写；重打标走显式 mutation 才允许覆盖 autoCaption）
- **日熔断**：`ASSET_CAPTION_QUOTA_DAILY`（默认 200，Redis INCR TTL 48h）——防误传千张素材库打爆配额；超限行停 PENDING 由批跑补
- 进程内信号量 3 并发（批跑防打爆）；单次失败不重试（既有约定），FAILED 落状态由 admin 重打标

### 5.4 打标 prompt（输出契约）

```json
{
  "title": "≤20字，客户视角标题（如：玻尿酸精华早晚使用步骤）",
  "scene": "TUTORIAL | PRICE | PRODUCT | CERT | PROCESS | OTHER",
  "imageText": "图内文字要点 ≤200字，价格/规格/步骤照抄原文（OCR）",
  "description": "视觉描述 ≤100字",
  "keywords": ["3-8 个客户真实会用的问法关键词"],
  "confidence": 0.85,
  "sendable": true
}
```

检索文本 = `title\n场景标签中文\nimageText\ndescription\nkeywords.join`——关键词轨吃 keywords/imageText（价格词、步骤词是 2-gram 命中主力），向量轨吃全文。

## 6. 检索融合（KnowledgeService.retrieve 扩展素材轨）

- `ensureCache` 顺带加载可检索素材（IMAGE + captionStatus=DONE + 未 sendForbidden + deletedAt:null），cached asset 增 `captionText / embedding / embeddingModel / sendAssetUrl / sendable`
- 素材轨打分与节点轨**同款纯函数**：`keywordScore(q, title, captionText)` + `fuse`（captionEmbeddingModel 与当前模型不一致则跳过向量分，同既有防御）
- 命中合成 `KnowledgeHit`：`nodeType:'IMAGE_ASSET'`（NODE_TYPES 标签「图片」）、content=captionText 摘要、`assets:[自身引用]`、score 同排序池
- **图片命中 ≤2**：排序后截断——防图片霸屏挤掉文本知识（售后政策类回答仍以文本为主）
- `formatForPrompt` 的素材行升级：`（可发图片 [asset:{id}]: {title}）`——把 id 暴露给 LLM 作 `sendImageAssetIds` 回抄锚点；不可发送素材不露 id
- `rebuildIndex` 扩展为「节点+可检索素材」全量重算（admin 既有按钮，模型变更后对齐用）

## 7. 出站动作（生成决策 + 投递）

### 7.1 契约扩展（infra/shared SalesLlmResponse）

```ts
sendImageAssetIds: string[]; // z.array(z.string()).max(4).catch([])
```

- kf-agent.service.ts:51 的字段清单 prompt + :57 重试 prompt 同步加字段
- 纪律写进 prompt：**发图时 reply 只给一句引导语**（如「步骤给您整理在这张图里啦～」），不复述图内文字（图文重复=体验灾难）；教程/价格/资质/流程图适合发，商品外观推荐走商品卡

### 7.2 消费点（kf.service.ts turn 处理段，:943 sendPaymentLink 分支旁）

钳制顺序（全部服务端硬执行，不信 LLM）：

1. `escalateToHuman || sendPaymentLink` → 不发图（逼单/转人工优先，语义互斥）
2. 白名单：`sendImageAssetIds` ∩ 本轮检索命中且 sendable 的素材 id（防编造，references 同范式）
3. 总闸 `KF_IMAGE_REPLY_ENABLED`（默认 false 灰度）+ 单轮 slice(0, `KF_IMAGE_REPLY_MAX_PER_TURN`)
4. 会话幂等 ×2：单会话（resetAt 后）同 asset 只发一次（哨兵 = ConversationMessage type=IMAGE + internalNote `image_reply:{assetId}`）；单会话累计 ≤ `KF_IMAGE_REPLY_MAX_PER_SESSION`（默认 2）

### 7.3 sendKnowledgeImage（KfReplyActionsService 新增）

```
fetch(sendAssetUrl 拼装 URL) → buffer（字节 >2MB 防御性拒发+warn，变体已保证，双保险）
→ uploadKfTempImage(buffer, `asset-{id}.jpg`)
→ media_id 按 sendAssetUrl 哈希 Redis 缓存 2.5 天（media_id 3 天有效；复刻 uploadCoverFromUrl 范式）
→ sendKfMessage(msgtype:'image') → 落库 { type:'IMAGE', content:title, internalNote:`image_reply:{assetId}` }
```

- 发送顺序：先 sendText(reply) 再发图（replyWithProductCard「先文后卡」同款）
- 失败不重试、不阻塞主回复（图发不出文本已送达；log + 落库省略）
- **管线路径**（KF_PIPELINE_ENABLED）：KfPipelineInterpreter 补同一调用点——动作语义收敛在本服务，两种编排天然一致

## 8. 平台参数矩阵（settings-catalog，VLM 不进 SystemSetting——照 F1.1 先例走 AgentProfile+LlmConfig）

| 键                               | 默认  | 语义                                         |
| -------------------------------- | ----- | -------------------------------------------- |
| `ASSET_CAPTION_ENABLED`          | false | 打标总闸；false = 素材不进检索轨（现状等价） |
| `ASSET_CAPTION_QUOTA_DAILY`      | 200   | 打标日熔断（Redis INCR）                     |
| `KF_IMAGE_REPLY_ENABLED`         | false | 出站发图总闸                                 |
| `KF_IMAGE_REPLY_MAX_PER_TURN`    | 1     | 单轮发图上限（服务端硬 slice）               |
| `KF_IMAGE_REPLY_MAX_PER_SESSION` | 2     | 单会话发图上限                               |

灰度顺序：开打标（无发送行为，纯数据建设）→ admin 抽查 caption 质量 → 开发送 → 按会话观察误发率。

## 9. Admin（P2 打磨，P1 仅最小可用）

- 素材库列表：captionStatus 徽标（DONE/SKIPPED/FAILED/存量null）+ autoCaption 摘要行 + 「重打标」「禁发」操作
- 批跑入口：复用知识库「重建索引」按钮区域的同款交互（统计返回 total/done/failed）
- PRICE 场景图提示人工复核（价格 OCR 错误直接发给客户是事故级）——列表标黄提醒

## 10. 可选 B 轨：qwen3-vl-embedding 图向量补充（本期不做，挂 P2）

- **何时才值得开**：F1.1 入站图片理解上线后，「客户发图问同款/长这样吗」需要**图搜图**（caption 文本对 caption 文本的间接匹配在此场景弱于图对图向量）
- 接入形态：`MultimodalEmbeddingService` 新建（照 EmbeddingService 形状，但 DashScope **原生格式** `input.contents`，OpenAI 兼容层不覆盖——协议适配收敛单文件，换供应商只动此文件）；`ContentAsset.imageEmbedding` 列；素材轨分数 = 0.5·文本轨 + 0.5·图向量轨（权重实施时调）
- 维度建议 1024；**不替换文本 embedding 主轨**（查询侧文本 query 与知识节点仍在现模型空间）

## 11. Spike 清单（半天）

| #   | 验证项                                                          | 备注                                      |
| --- | --------------------------------------------------------------- | ----------------------------------------- |
| 1   | qwen3-vl-plus JSON 输出（response_format 或 prompt 约定）       | 与 F1.1 spike③ 同一项，结论共享           |
| 2   | 发送变体规格实测：1280px/q82 海报类图在微信客服端的清晰度与体积 | 用 marketing/ 现成海报样本                |
| 3   | sharp 在生产 docker 镜像的安装与运行                            | 备选 jimp（纯 JS 无原生依赖，慢但零风险） |

## 12. 拍板点（待确认）

| #   | 决策                             | 推荐                                                                                                                                |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 打标后自动进检索 vs 全部人工审核 | **自动进**（confidence≥0.7 且 sendable）；低置信 SKIPPED + PRICE 场景标黄人工复核——全量人工审核会让素材库变成第二个没人维护的知识库 |
| 2   | 单轮发图上限                     | **1 张**（客服场景连发多图体验差；价格+教程并存的场景靠 LLM 挑最相关的一张）                                                        |
| 3   | B 轨（图向量）本期是否做         | **不做**，挂 P2 等 F1.1 上线后按「图搜图」真实需求拉动                                                                              |
| 4   | sharp 新原生依赖                 | **接受**（Node 生态标准，docker debian 装无坑）；不接受则 jimp 降级                                                                 |

## 13. 陷阱清单（实施者必读）

1. **LLM 编造 assetId** → 白名单硬过滤（本轮命中 ∩ sendable）+ slice 上限；references 同范式先例
2. **图片霸屏** → retrieve 排序后图片命中截断 ≤2，不与文本知识争 topK
3. **图文重复** → prompt 硬纪律「发图时 reply 只给引导语」；验收用例覆盖
4. **变体超 2MB/微信压缩发糊** → 变体规格（§5.2③）+ 发送前字节校验拒发双保险
5. **media_id 3 天过期重传风暴** → sendAssetUrl 哈希缓存 2.5 天（uploadCoverFromUrl 逐字节复刻）
6. **价格图 OCR 错误直发客户** → PRICE 场景标黄 + admin 禁发开关 + imageText「照抄原文」约束；不消除但三重缓解
7. **事件双投递重复计费** → 上传事务后直调，不走事件订阅（F1.1 §5.2 已踩实）
8. **Redis 降级** → 打标计费去重跳过（最多重复计费一次，可接受）；media_id 缓存 miss 即重传（先例同）
9. **embedding 模型漂移** → captionEmbeddingModel 落库记录，rebuildIndex 统一对齐（KnowledgeNode 同范式）
10. **「检索命中」≠「该发」** → LLM 决策 + sendable/scene + 幂等 + 配额四层守门；单测覆盖「命中但禁发」
11. **素材删除/停用** → 检索缓存随 invalidate 自然排除；已发出的图不撤回（微信无撤回语义，可接受）

## 14. 分期计划

| 期                      | 范围                                                                                                                                                                                                                             | 工作量 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| **P1a 打标+素材检索轨** | schema 迁移（ContentAsset 7 列）+ scene key/seed + llm-client content 放宽（若 F1.1 未先行）+ KfAssetCaptionService（CAS/SETNX/熔断/信号量）+ retrieve 素材轨融合 + rebuildIndex 扩展 + admin 最小操作（重打标/批跑/禁发）+ spec | 2 天   |
| **P1b 出站动作**        | SalesLlmResponse+prompt 扩展 + sendKnowledgeImage + kf.service 消费钳制 + interpreter 调用点 + 幂等/落库 + spec（含「命中但禁发」「escalate 互斥」用例）                                                                         | 1 天   |
| **Spike**               | §11 三项                                                                                                                                                                                                                         | 半天   |
| **P2**                  | admin 打标卡片打磨、B 轨 qwen3-vl-embedding（独立半天）                                                                                                                                                                          | 按需   |

## 15. 文档挂账与回写（拍板后执行）

1. backlog 新 section 挂账（建议编号 F1.2，KF 接待能力域）
2. 排期时功能规格进 PRD；kf-reception-flow.md 出站消息类型表补 IMAGE（AI 主动）行
3. 完成后：ROADMAP 台账 + backlog 划掉；真机用例挂 wecom-e2e-checklist（教程图命中发送 / 价格图禁发 / 图文连发单轮幂等 / escalate 互斥）
