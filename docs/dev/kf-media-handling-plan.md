# KF 入站多媒体处理方案（语音/图片/视频/文件）

> 2026-10-26 立项设计。由三角度独立方案（最小闭环/完整架构/成本稳健）+ 逐案对抗评审综合定稿，评审发现的实施级缺陷已全部吸收（见 §13）。
> **已定稿拍板（2026-10-26，§12 四项决策全部确认）**，实施前置仅剩：等在途 advisor-assignment Phase 0（约 754 行未提交）提交后 rebase + §14 五项真机 spike。

## 1. 背景与根因

**用户诉求**：「客服对语音和图片视频都没有反馈，这是不合理的。」

**根因（代码取证）**：`kf.service.ts:243-251` 的防抖入队过滤器 `origin===3 && msgtype==='text'` 把 image/voice/video/file 排除在反馈链路之外——媒体消息经 `extractContent`（:1216-1249）落库为 `JSON.stringify({media_id})` 后即终结：不进防抖、不触发任何回复。

**连带现状盘点**（设计必须一并覆盖，含对早期侦察的修正）：

| #   | 问题                                                                             | 位置                                                 | 性质                           |
| --- | -------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------ |
| 1   | 媒体消息静默无反馈                                                               | kf.service.ts:243-251 只放行 text                    | 本方案直接根因                 |
| 2   | 媒体静默推高 turnCount（只计数不回复，逼近转人工阈值）                           | :467-484 无类型累加                                  | 潜伏 bug，有回复后语义自然纠正 |
| 3   | **媒体对 LLM 完全不可见**（不是垃圾串进历史——主链路 :704 有 `type:'TEXT'` 过滤） | kf.service.ts:699-710                                | 语境缺失                       |
| 4   | `{"media_id"}` 垃圾串喂进画像/记忆提取 LLM                                       | customer-profile.service.ts:292-299 取样无 type 过滤 | 潜伏 bug，搭车修复             |
| 5   | 侧边栏最近会话裸 JSON 直出                                                       | sidebar-profile.service.ts:84-104 投影无 type        | 展示 bug，搭车修复             |
| 6   | admin 会话页 IMAGE 分支按 `img.url` 解析渲染裂图，VOICE/VIDEO/FILE 裸 JSON 直出  | SessionChatPage.tsx:262-275                          | 展示 bug，P1 一并修复          |
| 7   | 交接摘要看不到顾客发过图/语音（TEXT-only recentMessages）                        | escalation-router:358                                | 盲区，P1 顺带补齐              |
| 8   | 事件流 textPreview 为原始 JSON                                                   | kf.service.ts:541                                    | 小瑕疵，P0 顺手修              |

**媒体消息今天已有的正确耦合（不得破坏）**：turnCount 参与升级阈值、`conversation.message_received` 事件、48h 交互预判（:1030-1037）、回收锚点（reclaimIfHumanIdle :1082-1216 类型无关，媒体已参与排队等待时长计算）——媒体在「计数」但不在「对话」，本方案只补「反馈与理解」。

**企微平台硬约束**（官方文档已核，附于 §14 spike 清单来源）：

- sync_msg 里 image/voice/video/file 消息体**只有一个 `media_id`**（无缩略图/直链/file_name）；`GET /cgi-bin/media/get` 下载，**media_id 仅 3 天有效**；平台上限图片 2MB/语音 2MB/视频 10MB/文件 20MB
- 语音下载格式 amr（voice_format=0 默认）；`media/upload` 语音仅收 AMR ≤60s ≤2MB
- `send_msg_on_event` 仅支持 text；state=2/3/4 下普通 send_msg 被拒 95018；主动消息窗口 = 48h 且 5 条
- `media/upload` 受 60020 可信 IP 校验（已有 kf→自建应用双 token 降级先例 kf-api.service.ts:160-172）；**media/get 是否同样受校验：待 spike**

## 2. 目标与非目标

**目标**（优先级序）：

1. 顾客发多媒体消息必须尽快有反馈（先消灭沉默，哪怕降级话术）
2. 媒体内容可被理解（语音转写/图片描述）并接续既有 AI 接待链路
3. 落库可展示、可审计（管理端/侧边栏可看，画像/记忆可消费）
4. 成本可控、可灰度、全量计量

**非目标（本期不做，挂 backlog）**：视频内容理解（抽帧需引 ffmpeg）、amr 转码可播放、file 内容理解、失败补扫 Cron、mall/MINIAPP 通道同款改造（设计不排异）、出站媒体回复（voice/video 下行）、location/link 消息反馈、按客服账号灰度。

## 3. 总体架构：三级管线

```
L1 回执层（P0，零迁移零模型成本，确定性代码路径）
    媒体消息进防抖 → 三态批次判定 → 纯媒体批发分类型 ACK / 混合批跑 AI（媒体占位注入）
L2 资产化（P1，存储成本≈0）
    media/get 下载 → FileStorageService 转存（assets/kf/{yyyyMM}/）→ mediaAssetUrl 回写 → 全端可看可审计
L3 理解层（P1，推理成本，配额熔断，默认关）
    voice → ASR 转写 ／ image → VLM 描述 → mediaText 仅空写回填 → 纯媒体批补发内容化回复
```

核心原则：

- **content 永不覆写**——`{"media_id"}` 原始 JSON 保留（PRD F1「消息全量入库」审计承诺），理解结果走新字段
- **理解全部异步**——不在回调事务（拖长 sync 持锁）、不在防抖窗口、不在回复路径上做下载/推理；同步路径只有零成本 ACK
- **任何理解层失败不击穿「ACK 已发出」**——理解是尽力而为的增强，不是反馈的前置依赖
- **通道不排异**——全部改动落在 wechat-kf 适配层；理解段是 `buffer → 文本` 的通道无关纯函数；ConversationEngine（零 I/O 契约）零改动，mall 通道将来做同款 loadHistory 放宽即白拿

## 4. P0：回执层（消灭沉默）

### 4.1 入队放宽

`kf.service.ts:243-251` 过滤器放宽到 image/voice/video/file（受 `KF_MEDIA_REPLY_ENABLED` 总闸，false = 与现状一致静默落库）。媒体消息入同一 Redis 防抖队列（元素放类型标记即可，仅作触发信号）——防抖合并语义零改动（同 sessionKey 共用 list + timer 重置，图+文连发天然合并为一次 flush；flushAutoReply :613-617 只判非空，内容从 DB 重读）。

**Redis 不可用降级路径**（:556-568 直接调 executeAutoReply）：媒体消息跳过不触发（保持现状静默），仅文本消息走既有立即执行——不得让纯媒体突发在 Redis 故障时闯进完整 AI 回复链（对陈旧历史生成幻觉比沉默更糟）。

### 4.2 三态批次判定（executeAutoReply，全部在 state 闸门 :634-674 之后——结构上杜绝 95018）

批次口径从 DB 圈定：**最近一条「人工侧或非 media_ack 的 SERVICER 侧行」之后的顾客消息集合**。谓词复用回收主锚点 :1098-1106（`OR servicerUserId 非空 / origin='SERVICER'`），并排除 `internalNote` 以 `media_ack` 开头的行（ACK 行本身不得重置批次边界）；注意企微回捞的人工消息是 origin='SYSTEM'+servicerUserId，谓词必须 OR 兜住（同回收主锚点）。

| 批次构成                                 | 行为                                                                                                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 含顾客 TEXT（混合批）                  | 不发 ACK；媒体行以占位/转写映射进 recentMessages（§6），照常跑 AI 单次回复                                                                                            |
| ② 纯媒体批，存在「未到理解终态」的媒体行 | 发分类型 ACK（sendText 成功后落库 `internalNote='media_ack:{types}'`）+ 记 ackonly 闸票（Redis SETNX per kfMsgId，TTL 1h）→ return，不跑 AI                           |
| ③ 纯媒体批，全部媒体行已到终态           | 全 UNDERSTOOD → 跑 AI（转写已可见，内容化回复）；全 FAILED/EXPIRED/SKIPPED → 发 `KF_MEDIA_FALLBACK_REPLY` 引导话术 → return；混合结果 → 跑 AI（成功带转写、失败占位） |

- P0 无理解层时：所有媒体行无 mediaStatus，② 恒命中（纯媒体批永远 ACK）——逻辑天然退化正确
- P1 补触发 = 理解完成后 `enqueueForAutoReply` 复用防抖 → executeAutoReply 重新走三态判定 → ③ 命中跑 AI。**不需要独立的补发分支**，三态判定天然覆盖「理解快于防抖窗口」（小图秒回，无 ACK 无补发，单条回复）与「补触发」两种时序
- **state=3 人工接待 / state=2 排队中：媒体消息照常触发回收检查（与文本一致，净改善——今日排队顾客只发图永不触发回收检查）；未回收 → return 无 ACK**（顾问在企微原生界面能看到媒体，AI 插话失礼）
- ACK 防刷屏去重窗：会话最后一条 assistant 行 internalNote 以 `media_ack` 开头且距 now < 90s → 跳过本次 ACK（连发截图场景）
- ACK 分支可选顺带执行既有 turn-threshold 二维码兜底检查（媒体只加轮次却拿不到引导的语义缺口；实施时评估，单轮幂等机制现成）

### 4.3 P0 一并搭车（零迁移）

- `:541` textPreview 媒体行类型化（`[图片]`/`[语音]`），垃圾串不再进 conversation.message_received 事件
- 画像引擎取样（customer-profile.service.ts:292）媒体行投影为占位，垃圾串不再进提取 LLM
- LLM 历史加载（:699-710）放宽 + 占位映射（§6）——**混合批盲答修复在 P0 落地**：「看看这张图」+ 图片场景下 AI 至少承认收到图片并引导文字补充，而非幻觉盲答

## 5. P1：资产化与理解层

### 5.1 数据模型（一次迁移：3 列 + 1 枚举）

```prisma
enum MessageMediaStatus {
  PENDING      // 落库时理解总闸开启，待处理
  DOWNLOADING  // CAS 抢占后下载中（崩溃残留由超时复位，一期补扫挂账）
  DOWNLOADED   // 落盘完成（video/file 一期终态；类型白名单外/配额熔断停在此）
  UNDERSTOOD   // mediaText 已写入
  FAILED       // 下载或理解失败（可重试；一期靠日志手工，补扫挂账）
  EXPIRED      // media/get 返 40007 素材过期，终态
  SKIPPED      // 理解总闸关闭期落库 / 类型白名单外（恒落盘无推理）
}

model ConversationMessage {
  // …既有字段全部不动…
  mediaAssetUrl String?  @map("media_asset_url")           // 转存自有存储后的相对路径
  mediaText     String?  @map("media_text") @db.Text       // ASR 转写 / VLM 描述，仅空写回填
  mediaStatus   MessageMediaStatus? @map("media_status")
}
```

- 命名 `mediaAssetUrl` 对齐 file-url.ts 白名单既有口径（assetUrl 系），加入 `FILE_URL_FIELDS` 后 tRPC/REST 出口自动拼 SERVER_URL、入口自动剥离
- 不加 MIME/size 列（admin 渲染不需要，简单优先）；不加索引（日百级量级）；**存量数据不回填**（历史 media_id 已超 3 天必 40007）
- 不复用 ContentAsset（F10 概念规则：admin 营销素材库，客户入站媒体不混入）；不用 contextRef（页面上下文审计语义）
- 走 `/db-migrate` → `/sync` → 迁移入库；LlmCallType 枚举 + `ASR`（ALTER TYPE ADD VALUE 无表重写）+ 4 处代码联动（shared index.ts:1552 / llm-trace.service.ts:28-34 / admin enums.ts:188）+ `/enum-sync`

### 5.2 处理管线（KfMediaUnderstandService，新建）

接线：`batchPersistMessages` 事务提交后 fire-and-forget 直调（同 OneID 归并/画像更新范式），**不走事件订阅**（EventReplayService 每 2 分钟回放重播事件，订阅式必被双投递）。四层幂等 + 两道护栏：

1. **落库幂等**（既有）：kfMsgId 唯一索引，游标重放不产生重复行
2. **CAS 抢占**：`updateMany({id, mediaStatus:'PENDING'} → 'DOWNLOADING')`，count===1 才继续——并发/重跑不双跑
3. **计费去重**：推理前查 `kf:media:billed:{mediaId}`（SETNX，TTL 4 天 > 素材 3 天有效期）——防「写回失败重跑再计费」
4. **仅空写回填**：mediaText/mediaAssetUrl 一律 `updateMany({where:{id, xx:null}})`（ContactMemory「缺失=保留」范式）

- **进程内信号量 3 并发**：一次 sync 批混入大量媒体时防止 N 路并发下载/VLM 打爆内存与配额
- **转写空结果契约**：ASR 结果 trim 后 < 2 字符一律按 FAILED（不回填空串——空串会通过 `not: null` 过滤、以空占位进 LLM 并触发幻觉补答）
- 落库时构造行置 `mediaStatus='PENDING'` 仅当理解总闸开启；开关后开只覆盖新消息（补扫挂账，存量 3 天内媒体不补）

### 5.3 下载与转存（KfMediaAssetService，新建）

- `wecom-api.service.ts` 新增 `getMedia(accessToken, mediaId)`（GET /cgi-bin/media/get → Buffer，仿 uploadTempImage :351-371 错误处理；40007 → EXPIRED 终态）
- `kf-api.service.ts` 新增 `getKfMedia(mediaId)` 包装，复刻 :160-172 的 60020 双 token 降级（media/get 是否受校验待 spike，按受限设计则无论结论都正确）
- `FileStorageService.upload({buffer, mimetype, originalname}, 'assets/kf/{yyyyMM}/')`——UploadedFile 自带扩展名（voice=.amr / image=.jpg / video=.mp4 / file 按 mimetype 推断）；返回 URL 经 stripFileUrl 存相对路径

### 5.4 语音 ASR（KfMediaAsrService，新建，协议适配单文件）

- 形状照 EmbeddingService：自管 fetch + `llmTrace.record({callType:'ASR', sceneKey:'kf_asr', props:{audioMs, mediaId}})`，record 永不 throw
- 候选（amr 直传，均无需 ffmpeg，Whisper 系因不支持 amr 排除）：**腾讯云一句话识别**（官方口径原生 amr、≤60s 同步、约 3.2 元/小时；文档存「支持 amr vs 仅 wav/pcm」矛盾表述，**必须 spike**）＞ **DashScope Paraformer 录音极速版**（REST 形态，约 3.3 元/小时）＞ SiliconFlow/智谱 GLM-ASR（OpenAI 兼容端点存在性待验证）。换供应商只动此文件
- 配置：settings-catalog 独立段 `KF_ASR_API_URL / KF_ASR_API_KEY`（+ MODEL 如需），照 embedding 段先例 + system.router 健康检查行
- 埋点：LlmCallType.ASR，按时长计价无 token 列 → props.audioMs 记录、金额暂计 0；供应商回 usage 则记 inputTokens

### 5.5 图片 VLM（零客户端代码）

- 场景键 `kf_media_vision` 加入 `AgentProfileSceneKeySchema`（infra/shared/src/index.ts:1575，17→18 键；admin 表单与用量看板选项自动派生）；seed.ts 照抄 agentProfile.upsert（create-only `update:{}`，`thinkingEnabled:false` 防既有 thinking 吃满 maxTokens 坑）
- admin 配一条 LlmConfig 行（**qwen3-vl-plus**，DashScope compatible-mode `https://dashscope.aliyuncs.com/compatible-mode/v1`——content 数组 + image_url base64 data URI 已验证；下载后的图片直接 base64 喂模型，无需公网 URL）挂 AgentProfile.llmConfigId，多供应商兼容层零代码（DeepSeek 官方无视觉能力，必须第二供应商）
- `llm-client.service.ts` 两处 content TS 类型放宽（:66、:628）：`string | Array<{type:'text'|'image_url'; image_url:{url:string}}>`——wire 层 JSON.stringify 直传本就透明，纯编译期改动
- prompt 定向客服语境 + 幻觉硬约束：「只描述可见内容；转出图中文字/订单号/商品名；不确定明确说不确定；禁止推测价格/功效/承诺；≤300 字」；注入带来源前缀 `[图片描述]`（LLM 知道是机器生成）；spike qwen3-vl 是否接受 response_format=json_object，不接受则 chat() 纯文本输出

## 6. 语境注入：describeKfMessage 单源五端

模块导出单一纯函数 `describeKfMessage(msg)`，四处消费端 + admin 渲染统一：

| 消息形态                       | 映射                                                    |
| ------------------------------ | ------------------------------------------------------- |
| TEXT                           | content 原文                                            |
| 媒体 + mediaText               | `[语音转写] …` / `[图片描述] …`（cap 400 字防挤占窗口） |
| 媒体 无 mediaText（含 FAILED） | `[图片]（顾客发来图片，内容暂无法查看）` 等占位，不编造 |

- **LLM 历史**（kf.service.ts:699-710）：where 从 `type:'TEXT'` 放宽为「TEXT ∪ 四媒体类型」，take 20 不变（媒体行占名额，避免双查询与两套截断）；P0 无转写时全占位（混合批盲答修复），P1 起转写就绪行自动变实
- **交接摘要**（escalation-router:358）与**意图分类/管线 interpreter**：消费同一 recentMessages 数组，零签名改动自动受益——顾问第一次能看到「顾客发过图：内容是…」
- **画像/记忆引擎**（customer-profile.service.ts:292）：改吃 describeKfMessage——P0 去垃圾串，P1 起媒体内容以文本形态自然进 ContactMemory 双产出抽取（零结构性改动，对齐 vision 红线 4「记忆是上下文」；不新增记忆类型）
- **侧边栏**（sidebar-profile.service.ts:84-104）：投影 + type/mediaText（截断 60 字），RecentSession 类型化渲染
- **admin**（SessionChatPage.tsx:262-275）：IMAGE→`<img src={mediaAssetUrl}>`（替换现按 img.url 解析的裂图实现）、VOICE→转写文本块（amr 浏览器不可播，播放挂账）、VIDEO→`<video>`、FILE→文件名卡；FAILED 灰标。**验证用 `tsc -p tsconfig.app.json` 真检查（type-check.sh 对 admin 假绿）**

## 7. 平台参数矩阵（settings-catalog kf 组，业务配置全进 DB，env 零新增）

| 键                                            | 默认                                                           | 语义                                                           |
| --------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| `KF_MEDIA_REPLY_ENABLED`                      | **true**（已拍板）                                             | L1 回执层总闸；false = 现状静默落库                            |
| `KF_MEDIA_UNDERSTAND_ENABLED`                 | **false**                                                      | L2+L3 下载落盘+理解总闸（ACK 可单独开）                        |
| `KF_MEDIA_UNDERSTAND_TYPES`                   | "image,voice"                                                  | 理解类型白名单（csv）；video/file 二期前恒落盘停 DOWNLOADED    |
| `KF_MEDIA_ACK_TEXT_IMAGE/_VOICE/_VIDEO/_FILE` | 见 §4.2                                                        | 分类型 ACK 话术，商家可改                                      |
| `KF_MEDIA_FALLBACK_REPLY`                     | 「这条消息我暂时没能读取，麻烦您打字描述一下，马上为您处理～」 | 理解失败/全失败批引导话术                                      |
| `KF_MEDIA_QUOTA_SESSION_DAILY`                | 10                                                             | 单会话单日理解次数上限，超限 SKIPPED（ACK 照发）               |
| `KF_MEDIA_QUOTA_GLOBAL_DAILY`                 | 500                                                            | 全局单日理解熔断（Redis INCR 计数器，TTL 48h，近似配额可接受） |
| `KF_ASR_API_URL / _KEY / _MODEL`              | -                                                              | ASR 独立段（照 embedding 段先例）                              |

- **VLM 不进 SystemSetting**：AgentProfile(kf_media_vision).enabled + LlmConfig 行（管理端配 apiUrl/apiKey/model/单价）——与现有多供应商体系一致
- 灰度顺序：开回执（零成本，立即消灭沉默）→ 观察 → 开落盘 → spike 确认 media/get 通 → 白名单先 image 后 voice（image 纯 OpenAI 兼容链路，voice 有 amr 不确定性）→ 配额按实测校准
- **配额超限/白名单外 + ackonly 命中 → 复用 KF_MEDIA_FALLBACK_REPLY 补发一条引导**（防「ACK 承诺后无限等待」；SETNX kf:media:fallback:{kfMsgId} 防重）

**ACK 话术两层真实性原则**：默认文案必须「理解层开着与关着都真实」——用引导补充型而非承诺型（「正在听，请稍等」在理解关闭/视频文件/配额超限时是虚假承诺，制造「应答后永沉默」比纯沉默更糟）。默认值：

- 图片「收到您的图片啦～方便的话请补充一句想咨询的内容（如商品名/订单号），我能更快帮您处理」
- 语音「收到您的语音啦～如果方便，也可以直接打字描述，我都能看到哦」
- 视频「收到您的视频啦～请用文字补充一下您想咨询的问题，我来帮您处理」
- 文件「收到您的文件啦～请说明一下您的问题，我来帮您查看」

理解层稳定后商家可自行改成承诺式（届时语音/图片确有「稍等」语义）。

## 8. 降级与失败链（顾客侧永远先拿到 ACK；每层失败有确定归宿）

| 失败点                                        | 行为                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 回执总闸关闭                                  | 现状静默落库（运营显式选择）                                                                                              |
| state 2/3 未回收                              | 闸门 return，无 ACK 无补发（95018 保护，人工/排队既有语义）                                                               |
| ACK sendText 失败                             | log 不重试，**不落库**（无标记行 → 无补发闸票，等下条消息；避免「话术未送达先落库」污染历史与回收锚点的既有已知问题模式） |
| Redis 不可用                                  | 媒体消息不入队不触发（§4.1）；配额计数跳过（熔断失效可接受，异常场景）                                                    |
| media/get 失败（60020/网络）                  | FAILED（一期日志 + 手工；补扫挂账）；ACK 已保底                                                                           |
| 素材过期 40007                                | EXPIRED 终态永不重试                                                                                                      |
| ASR/VLM 失败/超时（单次调用不重试，既有约定） | FAILED → 纯媒体批走 ③ 引导话术；混合批靠占位容错                                                                          |
| ASR 空转写（trim <2 字符）                    | 同失败（§5.2 契约）                                                                                                       |
| FileStorage 落盘失败                          | FAILED；理解结果照常回填（展示降级为纯文本，不回滚理解）                                                                  |
| 供应商未配置                                  | resolve/校验失败走引导链路，不崩不重试风暴，LlmCallLog 记 failure 进看板可发现                                            |
| 转写/描述幻觉                                 | 缓解不消除：prompt 硬约束 + 来源前缀 + 400 字 cap + admin 原图回放审计                                                    |
| 补发时已转人工                                | 补触发走完整 executeAutoReply，state 2/3 未回收即 return（结构性安全）；转写已落库，交接摘要可见                          |
| worker 崩溃残留 DOWNLOADING                   | 一期无补扫，残留行不消费（等价 SKIPPED）；补扫 Cron 挂账后由超时复位重跑                                                  |

## 9. 成本核算（定位归因而非计费，公式沿用 llm-usage-agg）

```
C_图片 ≈ (TokIn_图[600-1500] + prompt[500-800] + TokOut[200]) 按单价 → qwen3-vl-plus(¥1/¥10 每百万) ≈ 0.002-0.005 元/张
C_语音 ≈ 时长 × 单价 → 腾讯云 3.2 元/小时 → 30s ≈ 0.027 元；讯飞免费额度内 0 元
C_二次回复 ≈ 一次 kf_reception 生成 ≈ 0.01-0.05 元；C_落盘 ≈ 0（OSS 千条×1MB ≈ 0.12 元/月）
单会话增量（媒体占比 20%、纯媒体批 30% 假设显式化）≈ 0.01-0.02 元 —— 远低于现文本链路单会话成本
GLOBAL_DAILY=500 熔断绝对封顶 ≈ 38 元/日；风险不在单价在失速，由双配额封顶
```

观测：VLM 走 LlmCallLog sceneKey=kf_media_vision 自动进 /llm-usage byScene/byModel 看板（prompt_tokens 已含图片 token，配 LlmConfig 单价即生效）；ASR 同埋点体系（聚合不按 callType 分组，零改动）；mediaStatus 分布 = 理解成功率（P1 日志+SQL 观察即可，不新建看板）。媒体调用与当次消息处理共用 traceId（kf.service.ts:716）→ 单条消息全成本归并。

## 10. 兼容性核对

| 耦合点                          | 结论                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 防抖合并                        | 零改动：同 list + timer，图+文连发 DB 按 sendTime 归并同轮；不动态延长 KF_DEBOUNCE_MS（理解已异步化，延窗只加延迟）                                               |
| 状态闸门 / 95018                | 结构性安全：ACK/补发都在 :634-674 闸门后（state 1 才可达）；不用 send_msg_on_event                                                                                |
| 转人工/回收                     | 锚点类型无关零改动；媒体入队后回收检查与文本对齐（净改善）；批次口径复用主锚点谓词 + media_ack 排除                                                               |
| turnCount                       | 保持无类型累加——有回复后语义才变正确；上线后观察误转人工率（媒体连发更快逼近阈值），必要时阈值按「含文本有效轮次」重新口径化                                      |
| 管线接管（KF_PIPELINE_ENABLED） | 零改动：recentMessages 在 tryRun 上游组装，硬编码路径与管线同源受益；不加 mediaUnderstand 管线步（stepOutputs v1 不进 generate prompt + seed 编排双源成本，不值） |
| 事件流/欢迎语/48h               | textPreview 类型化（P0）；预判类型无关零改动                                                                                                                      |
| MINIAPP                         | 零改动不排异：字段通道无关、理解段纯函数、mall loadHistory 同构放宽挂账                                                                                           |
| 在途 advisor-assignment         | 共文件 kf.service.ts / settings-catalog kf 组 / escalation-router / sidebar——**等 Phase 0 提交后 rebase 再动工**；入口函数与其改动函数级正交，冲突面小            |
| ACK 落库幂等                    | send_msg 响应含 msgid 时写入 kfMsgId → sync 回捞副本经唯一索引自然去重；internalNote 标记同时服务批次口径与去重窗（实施时真机确认回捞去重形态，进 spike 清单）    |

## 11. 分期计划

| 期                        | 范围                                                                                                                                                                                                                                                                  | 工作量               | 门槛                                                                                                                                                                                                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 回执层**             | 入队放宽 + 三态批次判定（②ACK/①混合占位）+ ACK 四键 + 去重窗 + textPreview/画像去污 + 历史放宽占位映射 + spec（纯图批 ACK/图文混合单回复/state 2/3 无 send/Redis 降级静默/ACK 关闭回归）                                                                              | 零迁移零模型，1-2 天 | **✅ 已落地（2026-10-26）**：`kf.service.ts`（decideMediaAck/入队放宽/历史放宽/textPreview/Redis 降级）+ `kf-media-describe.ts` 单源映射（画像/侧边栏投影同步去污）+ settings-catalog 5 键 + `kf.media-ack.spec.ts` 8 例；wechat-kf/customer-profile/sidebar 回归 230 例全绿；**真机验证待挂 wecom-e2e-checklist B 组** |
| **Spike**（真机，半天级） | ① media/get 60020 行为 + amr 实测下载 ② ASR 供应商 amr 直传 ③ qwen3-vl json_object ④ sync_msg file 是否带 file_name ⑤ send_msg msgid 回捞去重形态                                                                                                                     | -                    | 结论回写本文 §14                                                                                                                                                                                                                                                                                                        |
| **P1 资产化+理解**        | schema 一次迁移（3 列+2 枚举值）+ getMedia/双 token 降级 + KfMediaAssetService + KfMediaUnderstandService（CAS/信号量/配额/仅空写）+ KfMediaAsrService + kf_media_vision 场景 + llm-client 类型放宽 + 转写映射/补触发 + admin/sidebar 真渲染 + FILE_URL_FIELDS + 埋点 | 3-5 天               | 灰度开关逐层开                                                                                                                                                                                                                                                                                                          |
| **P2 挂账**               | 视频抽帧（ffmpeg 拍板后）、amr 转码可播、file 内容理解、补扫 Cron、mall 对齐、OSS 私有读签名 URL、mediaUnderstand 管线步重评估                                                                                                                                        | -                    | backlog 不排期                                                                                                                                                                                                                                                                                                          |

## 12. 拍板记录（2026-10-26，四项全部确认）

| #   | 决策         | 结论                                                                                                                                                                                     |
| --- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 文档挂账归属 | **独立 F1.1**（独立开关/成本/降级体系，塞 F1 膨胀主规格）；照 KOC/顾问分配先例：方案文档 → backlog 新 section → 排期进 PRD                                                               |
| 2   | 回执层默认值 | **默认 true**（用户诉求即消灭沉默；零成本零风险；false 随时可关回现状）                                                                                                                  |
| 3   | ASR/VLM 选型 | **按推荐执行**：ASR spike 后定（腾讯云一句话识别 → DashScope Paraformer → OpenAI 兼容端点，适配收敛单文件）；VLM = qwen3-vl-plus via DashScope compatible-mode（兼容端点/base64 已验证） |
| 4   | 视频深度     | **一期仅 ACK+落盘**（频率未知不为低频场景背 ffmpeg 运维成本，用数据决定二期抽帧）                                                                                                        |
| 5   | ffmpeg       | **不引入**（amr 直传候选充足；Whisper 系排除）                                                                                                                                           |
| 6   | 隐私合规     | **接受现有访问模型，挂账后议**：客户媒体经 express.static/OSS 公开 URL 可达与营销素材同模型；登记风险，OSS 私有读+签名 URL 挂 P2                                                         |

## 13. 对抗评审吸收记录（实施者必读的陷阱清单）

按原文实现必坏、已在本文修正的评审发现：

1. **补发自锁**：ACK 行是媒体消息之后的 SERVICER 行，「之后无 SERVICER 回复」必命中 ACK 自己 → 补发永不触发。修正：批次口径排除 media_ack 标记行（§4.2），三态判定天然覆盖补触发
2. **回捞污染**：人工回复在回捞中是 origin='SYSTEM'+servicerUserId，批次谓词必须 OR 兜住（复用回收主锚点 :1098-1106 形状），否则漏判人工介入
3. **事件双投递**：EventReplayService 每 2 分钟重播事件，订阅式理解层必被双触发重复计费。修正：事务后直调 + CAS + billed SETNX（§5.2）
4. **Redis 降级直闯 AI 链**：enqueue 降级路径无批次直调 executeAutoReply，纯媒体突发会对陈旧历史幻觉。修正：降级路径媒体不触发（§4.1）
5. **混合批盲答**：flush（3s）早于理解完成（5-15s），「看看这张图」场景 AI 对图片全盲。修正：P0 即占位注入历史（§4.3/§6）
6. **承诺型 ACK**：视频/文件/配额超限路径无内容化回复，「正在查看请稍等」是虚假承诺。修正：两层真实性话术 + 超限补引导（§7）
7. **空转写幻觉**：ASR 空串会通过 not:null 过滤触发幻觉补答。修正：trim<2 字符按 FAILED（§5.2）
8. **sentinel 脆弱**：字符串前缀判定存在前缀错位与顾客文本误判风险。修正：批次构成从 DB 圈定，队列元素仅作触发信号（§4.2）
9. 三列一次迁移（避免两次 /db-migrate）；配额超限 SKIPPED/DOWNLOADED 语义统一（§5.1/§7）；LlmCallType ASR 枚举 ALTER TYPE 需 PG≥12（生产版本待确认）

## 14. Spike 清单与文档来源

| #   | 验证项                                                                                           | 来源/方法                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | media/get 是否受 60020 可信 IP；amr 实测下载（采样率 8k/16k）                                    | 真机发一条图片+一条语音；sync_msg 消息体仅 media_id（developer.work.weixin.qq.com/document/path/94670）；media/get 规则与 830002 分块（/document/path/90254） |
| 2   | ASR 供应商 amr 直传（腾讯云一句话 1093/35686 vs DashScope Paraformer）                           | 各发一条真机语音过转写；矛盾表述以实测为准                                                                                                                    |
| 3   | qwen3-vl 是否接受 response_format=json_object（help.aliyun.com/zh/model-studio/compatible-mode） | 不接受则 chat() 纯文本                                                                                                                                        |
| 4   | sync_msg file 消息是否带 file_name（94670）                                                      | 决定落盘文件名                                                                                                                                                |
| 5   | send_msg 响应 msgid 与回捞去重形态（94677：48h 窗口 5 条上限）                                   | 真机确认 ACK 行 kfMsgId 幂等形态                                                                                                                              |
| 6   | 生产 LlmConfig 实际供应商与单价                                                                  | 上线后 /llm-usage 实测校准成本公式                                                                                                                            |

## 15. 文档挂账与回写（定稿后执行）

1. 本文定稿（拍板 §12 后）→ `docs/product/backlog.md` 新 section 挂账（来源/红线结论/六元组/分期）
2. 排期时功能规格进 PRD（F1.1），kf-reception-flow.md §9 对照表补媒体行（§1 表 #1-#8 对应处理），§11 已知限制补 ACK 位置说明
3. 完成后：ROADMAP 台账 + prd-implementation-status 快照 + backlog 划掉；真机验证用例挂 wecom-e2e-checklist B 组（4 类型各一条 / 图文连发单回复 / state2/3 无 send / media_get 60020 / amr 转写 / 配额熔断 / 补发竞态）
