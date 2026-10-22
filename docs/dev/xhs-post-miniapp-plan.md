# 小红书发布台小程序 —— post-note-button 自动化发布方案

> 目标：消除「复制文案 → 存图 → 切 App → 粘贴 → 传图 → 打标签」的手工搬运，员工在小红书 App 内一键带料发布，发布结果自动回填任务状态。
> 首发范围：CAROUSEL（图文卡片）任务；COPY 纯文案后续再接（media-info 必填，需占位图策略，见 §8）。

---

## 0. 依据（官方文档已核实，2026-10 抓取）

| 文档                                                             | 要点                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [post-note-button](https://miniapp.xiaohongshu.com/doc/DC743133) | 小红书**小程序**开放能力组件。`title`(≤20字符) / `content`(≤1000字符) / `tags`(英文逗号分割) / `media-info`(必填 JSON，图片 1–18 张或视频 1 个二选一) / `miniapp-session-info`(自定义字段，回调带回) / `binderror`(参数校验失败回调)。版本：IDE ≥ 2.3.1、基础库 ≥ 3.105.1、客户端 ≥ 8.53，需开启基础库 2.0 架构编译 |
| 图片 url 规则                                                    | 仅支持 `https://`；**响应头必须返回 `content-disposition: inline;`**；图片/视频 url 二选一，多传触发校验失败                                                                                                                                                                                                        |
| [笔记发布回调](https://miniapp.xiaohongshu.com/doc/DC294446)     | 发布成功推送 `Event=NOTE_CHANGE`，参数 `NoteId` / `AppId` / `OpenId` / `PublishTime`，推送需解密（DC519884）                                                                                                                                                                                                        |
| [xhs.postNote](https://miniapp.xiaohongshu.com/doc/DC604617)     | **仅小组件可调用**（客户端 ≥ 8.94），小程序内不可用 → 不采用，统一用 post-note-button                                                                                                                                                                                                                               |

⚠️ 这是**小红书小程序**生态的组件，与 `apps/miniapp`（微信小程序/uni-app）无关。uni-app 不支持小红书平台，发布台用**原生小红书框架**（xhsml）开发。

---

## 1. 总体链路

```
Admin 派发（现有 dispatch，READY → EXPORTED）
  → 生成 6 位绑定码（绑 assignee，24h 有效）+ 企微通知文案改为引导发布台
  → 员工在小红书 App 打开「发布台」小程序
      ├ 首次：xhs.login() 拿 code + 输入绑定码 → 后端换 openid、绑定 Employee、发 token
      └ 任务列表/详情：<post-note-button> 预填 title/content/tags/media-info，
        miniapp-session-info = { taskId }
  → 用户点按钮 → 小红书原生发布页（内容预填，用户可改可确认）→ 发表
  → 小红书服务端推送 NOTE_CHANGE → API 回调端点（解密、幂等）
  → 回填 ContentTask.publishRef.{noteId,openId,publishTime} + 状态 → PUBLISHED
  → Admin 任务列表展示发布回执
```

红线核对：XIAOHONGSHU 通道红线是「公域物料禁止注入 ContactMemory」——本方案只在**既有物料出口**上加发布渠道，不触碰记忆链路，无冲突。

---

## 2. 数据库（infra/database，一次迁移）

### 2.1 状态机扩展

```
enum ContentTaskStatus 增加：
  PUBLISHED  // 小红书已发布（回调 NOTE_CHANGE 回填；终态）

CONTENT_TASK_TRANSITIONS 增加：
  EXPORTED: ['PUBLISHED']
```

`publishRef`（已有 Json）复用，回填形状：
`{ channel: 'XHS_MINIAPP', noteId, openId, publishTime, syncedAt }`

### 2.2 新表

```prisma
// 员工 × 小红书账号绑定（一人一 openId；换手机重登覆盖）
model XhsBinding {
  id         String   @id @default(cuid())
  employeeId String   @unique @map("employee_id")
  openId     String   @map("open_id")
  appId      String   @map("app_id")
  boundAt    DateTime @default(now()) @map("bound_at")
  employee   Employee @relation("XhsBindingEmployee", fields: [employeeId], references: [id], onDelete: Cascade)
  @@unique([appId, openId])
  @@map("xhs_bindings")
}

// 一次性绑定码（dispatch 时生成，进企微通知文案）
model XhsBindingCode {
  id         String    @id @default(cuid())
  code       String    @unique // 6 位数字
  employeeId String    @map("employee_id")
  expiresAt  DateTime  @map("expires_at")   // 24h
  usedAt     DateTime? @map("used_at")      // 首次绑定成功即消费
  createdAt  DateTime  @default(now()) @map("created_at")
  @@index([employeeId])
  @@map("xhs_binding_codes")
}

// 发布回执流水（NoteId 唯一做幂等；原始报文留审计）
model XhsNotePublish {
  id          String   @id @default(cuid())
  noteId      String   @unique @map("note_id")
  taskId      String   @map("task_id")      // 来自 miniapp-session-info
  openId      String   @map("open_id")
  publishTime DateTime @map("publish_time")
  raw         Json?                          // 解密后原始事件
  createdAt   DateTime @default(now()) @map("created_at")
  @@index([taskId])
  @@map("xhs_note_publishes")
}
```

---

## 3. API（apps/api，新模块 `src/modules/xhs/`）

### 3.1 对外回调（非 tRPC，原生 Controller）

`POST /api/xhs/callback`（路径以开放平台回调配置为准）

- 解密：按 DC519884（开放平台消息推送 Token/EncodingAESKey 走 Settings 注入，`XHS_APP_ID` / `XHS_SECRET` 同批新增 env + docs/ops/env-configuration-guide.md）
- 处理：`Event=NOTE_CHANGE` → 事务内
  1. `XhsNotePublish` upsert by noteId（重复推送直接 200 幂等返回）
  2. 校验 `XhsBinding.openId` 存在且其 employee 是该 task 的 assignee（防伪造/串号）
  3. `XhsNotePublish` 落库 + `ContentTask.publishRef` 回填 + `EXPORTED → PUBLISHED`
- 签名/解密失败一律 4xx，不落库

### 3.2 小程序端接口（Controller + 轻量 JWT，新 `type: 'xhs-user'`）

| 端点                             | 说明                                                                                                                                                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/xhs/miniapp/session`  | body `{ code, bindingCode? }`：code → 调开放平台 code2Session 换 `openid`；有 bindingCode 则消费绑定码建 `XhsBinding`；签发 `{ sub: bindingId, employeeId, type: 'xhs-user' }` 短时效 token（复用 JwtStrategy 分支模式，仿双用户认证体系加第三类） |
| `GET /api/xhs/miniapp/tasks`     | 当前员工的待发布列表：`channel=XIAOHONGSHU AND status=EXPORTED AND assigneeId=me`，返回标题/封面/产物摘要                                                                                                                                          |
| `GET /api/xhs/miniapp/tasks/:id` | 发布物料包：`title=titleOptions[0]`、`content=body`、`tags=hashtags.join(',')`、`images=generatedAssetIds → 公网 URL`、`taskId`。图 URL 服务端拼 SERVER_URL（复用 file-url 白名单出口模式）                                                        |

安全要点：数据隔离沿用「员工只看派给自己的任务」；token 必含 `type` 字段，Strategy 拒绝其他 type 访问管理端路由（同既有约束）。

### 3.3 dispatch 改造（content-task.service.ts）

- `dispatch()` 生成 `XhsBindingCode`（未用过/未过期则复用最新一条，避免每次派发换码）
- `notifyAssignee()` 文案改为：

```
📋 小红书物料已派给你《{主推标题}》
打开小红书 App → 搜索「{发布台名称}」小程序 → 一键发布
首次使用输入绑定码：{code}
（物料预览：{serverUrl}/sidebar/#/materials/{id}）
```

### 3.4 静态图片响应头（post-note-button 硬要求）

`main.ts` 静态服务（uploads）显式补 `Content-Disposition: inline`，并验证：

- 图片 URL 公网匿名可读（小红书服务端抓图，不能有鉴权/防盗链拦截）——若 uploads 现为公开静态目录则已满足，联调时用 `curl -I` 验证响应头
- SERVER_URL 必须为 https（生产既已满足）

---

## 4. 小红书小程序（新 `apps/xhs-miniapp`，原生框架）

3 个页面，无 UI 框架依赖：

```
apps/xhs-miniapp/
├── project.config.json
├── app.json / app.js / app.xss
├── pages/
│   ├── login/      # 绑定码输入 + xhs.login 换 session
│   ├── tasks/      # 待发布列表（下拉刷新）
│   └── task-detail/ # 物料预览 + 发布按钮
└── utils/api.js    # 封装 request（域名白名单在开放平台后台配置）
```

task-detail 核心片段（按官方示例）：

```xhsml
<post-note-button
  type="default" size="large"
  title="{{task.title}}"
  content="{{task.content}}"
  tags="{{task.tags}}"
  media-info="{{mediaInfo}}"
  miniapp-session-info="{{sessionInfo}}"
  binderror="onBindError"
/>
```

```js
// mediaInfo: JSON.stringify({ image_resources: task.images.map(url => ({ url })) })
// sessionInfo: JSON.stringify({ taskId: task.id })
Page({
  onBindError(e) {
    /* e.detail.errMsg → toast（超字数/图数越界/格式错） */
  },
});
```

约束处理：

- `title` 截断到 20 字符、`content` 1000 字符在**服务端**出口处兜底截断（生成契约本就 ≤20/≤1000，双保险），tags 拼接后复核长度
- 图片 > 18 张取前 18（CAROUSEL 上限 7+封面，正常不会触达）
- `binderror` 时展示具体 errMsg，不影响物料查看兜底（保留现有复制/存图路径的提示文案）

---

## 5. Admin（apps/admin）

- `ContentTaskListPage`：状态列增加 `PUBLISHED` 展示；`publishRef` 有 `noteId` 时显示「已发布」徽标 + 笔记 id（点击复制）
- 无需新页面；派发表单不动

---

## 6. 里程碑与依赖

| 阶段               | 内容                                                                                                                                             | 依赖                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| M0（线下，可并行） | 企业主体入驻小红书小程序开放平台；创建「发布台」小程序；申请发笔记组件能力；配置 request 合法域名（API 域名）与消息回调 URL/Token/EncodingAESKey | 无                            |
| M1                 | Schema 迁移 + `modules/xhs`（session/callback/tasks）+ 静态头 + dispatch 文案                                                                    | M0 拿到 AppId/Secret/回调密钥 |
| M2                 | `apps/xhs-miniapp` 三页面                                                                                                                        | M1 接口就绪                   |
| M3                 | Admin 回执展示                                                                                                                                   | M1                            |
| M4                 | 真机联调（客户端 ≥ 8.53、基础库 ≥ 3.105.1、IDE 2.0 架构编译）+ 小程序提审                                                                        | M0–M3                         |

完成后更新 `docs/ROADMAP.md` 台账与 `docs/product/backlog.md`。

---

## 7. 风险与开放问题

1. **回调解密细节**：DC519884 需登录开放平台查看完整规范（加密模式/报文格式），M0 时核对；本方案预留 raw Json 兼容
2. **图片公网可读**：uploads 若后续加鉴权，需为 content-assets 引入签名 URL 方案（本期验证现状即可）
3. **小程序审核**：内部工具类目提审时准备说明材料（员工发布工具，无交易）；发笔记组件若需额外能力申请，M0 提前办
4. **code2Session 端点**：以开放平台「登录」文档为准（与微信 code2Session 同构，M0 核对）
5. **openId 稳定性**：回调 OpenId 与登录 OpenId 是否同 appId 维度一致——M4 联调首条真机笔记验证
6. COPY 纯文案任务 media-info 必填 → 后续可规定封面占位图（品牌模板图）或生成首图，见 §8

---

## 8. 后续扩展（本期不做）

- COPY 任务支持：占位封面图策略（品牌模板图 / AI 生成首图）
- 发布后数据回流：笔记阅读/互动数据接口（如有开放）→ 任务效果统计
- DOUYIN 通道对齐调研（抖音开放能力是否存在同类组件）
