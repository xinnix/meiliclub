# 问小芬语音输入方案（miniapp 按住说话 → 语音转文字）

> 目标：小芬对话（`apps/miniapp` 独立页 + 底部抽屉）支持「按住说话」——按住录音、松手后语音转文字回填输入框，用户确认/编辑后走现有 `send()` 发送。方案两端通用：mono 仓库（`luolifen-mono/staffapp`）的小芬助手（`pages/ai/chat.vue` + `ai-chat-sheet.vue`，麦克风图标已占位）按同一交互模式落地。
>
> 不做语音对话闭环（TTS 播报/语音消息），不做流式识别；v1 就是「按住说话 → 转文字 → 可编辑再发」。

---

## 0. 依据（外部事实已核实，2026-12 抓取）

| 事实                           | 要点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 来源                                                                                                                                                                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 微信同声传译插件不可靠         | 插件（WechatSI，`wx069ba97219f66d99`）2023-12 起大面积 `80200 input text timeout`；2024-09 起 VoIP 层持续故障（`VoIP init fail`/`fail inspect ticket`），2025-03 社区仍有人复现且无官方修复公告。**2026-12 复核：插件官方文档页已 404（`production/plugins/WechatSI.html` 失效），微信开放文档 API 全量索引中不存在任何原生语音识别 API（无 `wx.createSpeechRecognitionManager`/`wx.createSpeechRecognition`——搜索摘要中的此类 API 名称对应文档全部 404）**                                                                                                                                                                                                                                                                                                                            | [插件无法使用解决办法](https://cloud.tencent.com/developer/article/2257679)、[开放社区 80200 故障帖](https://developers.weixin.qq.com/community/develop/doc/000c82a7b58638dc3f4c9e5b656c00)、微信开放文档 API 索引实抓（2026-12-09）                    |
| qwen3-asr-flash 可用作后端 ASR | OpenAI 兼容 `POST {ASR_API_URL}/chat/completions`，`content: [{type:'input_audio', input_audio:{data:'data:audio/mp3;base64,<b64>', format:'mp3'}}]`——**data 字段只收音频 URL 或 Base64 Data URI（`data:audio/…;base64,` 前缀），裸 base64 会被当 URL 解析报 400「The provided URL does not appear to be valid」（2026-12-09 官方文档 Usage limits 表「URL or Base64 Data URI」+ 中转站实测三形态核实）**；支持 wav/mp3/opus/flac/aac/amr/m4a，单文件 ≤10MB / ≤5min；支持语境/热词偏置（免费）；qwen3-asr-flash 按秒计费（≈0.00022 元/秒，5 秒一句话 ≈ 0.0011 元），新用户 100 小时/90 天免费；qwen-audio-3.1-asr-flash（官方现主推）只有 DashScope 原生协议（`/api/v1/services/aigc/multimodal-generation/generation`，data 传音频 URL），千问AI平台中转站的 compatible-mode 上不可用 | [Non-real-time speech recognition](https://www.alibabacloud.com/help/en/model-studio/non-realtime-speech-recognition-user-guide)（2026-11-30 版）、[qwen-asr-quickstart]、[千问AI平台模型页](https://www.qianwenai.com/models/qwen-audio-3.1-asr-flash) |
| 小程序录音                     | `uni.getRecorderManager()`（wx 同名 API 封装）：`start({format:'mp3', duration:60000})`，onStop 回调给临时文件路径；授权 `scope.record` 运行时自动弹窗（manifest 的 `permission` 字段仅支持 userLocation 的 desc 声明，录音无需声明，但小程序后台隐私指引必须声明「麦克风」）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 微信基础库文档                                                                                                                                                                                                                                          |

结论：主路径 = **前端录音 → 后端 ASR（qwen3-asr-flash）→ 文字回填**；与现有 LLM 网关同构（OpenAI 兼容 + 平台参数），两端（meiliclub miniapp / mono staffapp）共用同一后端端点。

---

## 1. 总体链路

```
用户按住「按住说话」
  → uni.getRecorderManager().start({format:'mp3', duration:60000})
  → 松手（上滑 = 取消）：onStop 拿临时音频文件
  → uni.uploadFile POST {API}/api/assistant/asr（multipart，file 字段）
  → API：buffer → base64 → 调 DashScope OpenAI 兼容 chat/completions
  → 返回 { text } → 前端回填 input（不自动发送，用户可编辑/取消）
  → 用户点发送 → 现有 send()（sessionId / chat / SSE 均不动）
```

- 识别失败/超时：toast 提示，输入框保持原内容，不污染对话历史。
- 会话链路零改动：ASR 只是小芬的输入手段，`useAssistantChat`（meiliclub）/ `useAiChat`（mono）的 send 逻辑不动。

## 2. 交互设计

输入行左侧麦克风图标（mono 已有）→ 点击进入**语音模式**：input 切换为「按住 说话」长条按钮（微信范式），再点键盘图标切回文字模式。语音模式内：

| 手势                                     | 行为                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| touchstart                               | 收键盘 → `start()` 录音；按钮高亮 + 提示「松手结束，上滑取消」+ 计时                |
| touchmove 上滑超出按钮区域（dy < -40px） | 标记 cancel，视觉变「松手取消」                                                     |
| touchend（未取消）                       | `stop()` → onStop → 上传转写 → 文字回填 input，切回文字模式（光标在末尾，便于修改） |
| touchend（已取消）                       | `stop()` 丢弃，toast「已取消」                                                      |
| touchcancel                              | 同取消路径                                                                          |
| 录满 60s                                 | duration 到点自动 onStop → 正常转写                                                 |
| 授权拒绝（start fail 含 auth deny）      | showModal 引导 `uni.openSetting` 开录音权限                                         |
| 转写中                                   | 按钮区显示 loading「识别中…」，禁止重复按住                                         |

录音权限首次使用由系统自动弹窗；「与 typing 互斥」（小芬回复中不进入录音）。

## 3. meiliclub miniapp 改动

| 文件                                         | 改动                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/composables/useAssistantVoice.ts`（新） | 录音/手势/上传/授权状态机：`startHold / endHold / cancelHold`、`voiceMode`、`transcribing`、错误文案；供独立页与抽屉共用（同 `createAssistantChat` 复用模式） |
| `src/api/assistant.ts`                       | 加 `asrTranscript(filePath)`：`uni.uploadFile` → `POST /assistant/asr`，带 `anonHeader()` + Bearer（http.ts 登录态规则对齐）                                  |
| `src/pages/assistant/index.vue`              | 输入行加麦克风/键盘切换 + 「按住说话」按钮（`#ifdef MP-WEIXIN`，H5 隐藏）                                                                                     |
| `src/components/AssistantSheet.vue`          | 同上（抽屉输入区）                                                                                                                                            |
| `manifest.config.ts`                         | `mp-weixin` 无需新增 permission 声明（录音运行时授权）；确认无其他遗漏                                                                                        |

H5 端 v1 不启用（uni H5 的 getRecorderManager/MediaRecorder 兼容性参差，且生产仅微信小程序）：`#ifdef MP-WEIXIN` 条件编译，H5 不渲染麦克风。

## 4. 后端改动（apps/api）

**端点**：`POST /api/assistant/asr`（挂在 `modules/assistant/rest/assistant.controller.ts`）

- Guard 沿用 `OptionalUserJwtAuthGuard` + `x-anon-id`（mono 端 mallToken 是 staff JWT 体系，user guard 认不出——匿名兜底可用，后续要身份归因再扩 staff guard）。
- 限流 `@Throttle({ default: { limit: 20, ttl: 60_000 } })`——独立于 chat 的 10/min（一次语音 ≈ 一次输入，但留出重试余量）。
- `@UseInterceptors(FileInterceptor('file'))`（Nest 默认 memoryStorage，`file.buffer` 直接可用，不落盘）；校验：大小 ≤10MB、扩展名白名单（mp3/aac/wav/m4a）。
- Service：buffer → base64 → fetch `{ASR_API_URL}/chat/completions`（body 见 §0），超时 15s；返回 `{ text }`；失败抛 502 + 可读文案。
- 走 `LlmClientService` 新增独立方法 `transcribeAudio(params)`（不塞进 `chatVisionJson`），复用其 fetch/错误分类/trace 埋点（sceneKey `mall/asr`），保持可观测性一致。

**平台参数**（`infra/shared/src/settings-catalog.ts` 新增，业务配置必须走 SystemSetting，不进 .env）：

| key           | type   | 说明                                                     |
| ------------- | ------ | -------------------------------------------------------- |
| `ASR_API_URL` | text   | 缺省 `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `ASR_API_KEY` | secret | 阿里云百炼 API Key                                       |
| `ASR_MODEL`   | text   | 缺省 `qwen3-asr-flash`                                   |

## 5. mono 落地（luolifen-mono/staffapp，✅ 2026-12-09 已落地，next 分支未提交——树上另有他人 WIP，提交需另议）

| 文件                                    | 改动                                                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `staffapp/components/ai-chat-sheet.vue` | `tipVoice()` 的 toast 换为语音模式切换（UI 已有麦克风占位）                                                                                     |
| `staffapp/pages/ai/chat.vue`            | 整页输入区同模式                                                                                                                                |
| `staffapp/cool/service/mall.ts`         | `rawRequest` 是 JSON 形态——加 `mallUpload()`（`uni.uploadFile` 直连 `mallBaseUrl` + Bearer mallToken，401 重签重试一次，对齐 mallRequest 语义） |
| `staffapp/components/ui-icon.vue`       | 补 keyboard 图标（模式切换用）                                                                                                                  |
| `staffapp/manifest.json`                | 无需新增（录音运行时授权）                                                                                                                      |
| 新 composable                           | `staffapp/hooks/useVoiceInput.ts`：与 meiliclub 版同构（录音状态机复制，上传/会话层换 mallUpload）                                              |

认证：mallToken（staff JWT）对 meiliclub 的 `/assistant/asr` 是匿名请求——带 `x-anon-id`（staffapp 设备级生成持久化）走限流兜底；音频转写无数据查询，匿名风险可控。

## 6. 运营前置

1. 阿里云百炼开通 + API Key（新用户 100 小时免费额度；按 5 秒/次估算，1000 次 ≈ 1.1 元）。
2. 两个小程序后台（meiliclub miniapp appid、mono `wx379969ae538733fc`）「用户隐私保护指引」补充声明**麦克风/录音功能**——2023.9 后未声明会导致真机 `wx.authorize` 直接失败。

## 7. 验证计划

| 层      | 验证                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 后端    | curl 上传 mp3 样本 → 返回正确转写；>10MB/非法扩展拒收；限流触发 429；ASR key 未配置时降级报错文案                                                |
| miniapp | 微信开发者工具走通主流程；**真机**验证（录音 API 工具/真机行为有差异）：按住/松手/上滑取消/60s 自动停/授权拒绝引导/转写回填可编辑/发送进现有会话 |
| mono    | 真机同上 + 未签票（无 mallToken）时匿名链路可用                                                                                                  |
| 回归    | H5 dev 端小芬对话不受影响（无麦克风按钮）、文字输入路径回归                                                                                      |

## 8. 备选与明确不做

| 选项                                        | 结论                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 微信同声传译插件（前端直识，零后端）        | ❌ 不做主路径：2024-09 起服务端持续故障且 2026-12 复核官方文档已 404、无原生语音识别 API（§0）；若要低成本验证是否恢复，可做 spike：小程序后台搜插件 ID 能否添加 + demo 跑 `getRecordRecognitionManager` 看 80200，约 30 分钟，但证据不支持投入。录音体验本方案已覆盖（按住说话发生在小程序端，仅识别引擎在后端） |
| 腾讯云一句话识别（后端 REST）               | ⚠️ 备选：≈0.017 元/次（qwen3-asr 的 15 倍以上），无免费热词偏置；如需换供应商，OpenAI 兼容层换 URL/模型即可，平台参数已留出切换位                                                                                                                                                                                 |
| LLM 直接吃 audio（qwen-omni 类多模态）      | ❌ 不做：识别不可见不可编辑，且与对话模型耦合（当前 deepseek 不支持）；ASR 独立成端点后随时可升级                                                                                                                                                                                                                 |
| 流式识别（onFrameRecorded + WebSocket ASR） | ❌ v1 不做：按住说话平均 <10s，整段转写延迟 1-2s 体感足够                                                                                                                                                                                                                                                         |
| TTS 语音播报回复                            | ❌ 超出诉求，v2 再议                                                                                                                                                                                                                                                                                              |

## 9. 工作量预估

miniapp（composable + 两入口 + api）≈ 1 天；后端（端点 + service + catalog + spec）≈ 0.5 天；mono ≈ 0.5 天；运营前置 + 真机验证 ≈ 0.5 天。合计 **2-3 天**。
