# 如故 Remo（repo: weSale）转型计划与进度

> 最后更新：2026-09-24。本文档是项目路线图与进度台账。当前方向：**B2B 商家工具 · 人机协同形态**（微信客服 AI 全自动接待 + 企微侧边栏 AI Copilot + 会员积分留存 + landing 获客线），2026-09-08 由「全自动销售」修订而来，决策依据见文末附注，产品定义见 `docs/product/prd.md`（PRD v2.1，SSOT），**方向蓝图见 `docs/product/vision.md`（AI 原生私域终态 + 防走偏红线，新需求先过红线检查）**，MVP 落地剧本见 `docs/product/mvp.md`，演示蓝本已归档（`docs/archive/demo-blueprint.md`）。

## 一、产品定位（转型后）

| 决策点   | 结论                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 产品定位 | **B2B 商家工具**：帮电商/私域商家卖他们自己的商品，按订阅收费                                                                        |
| 产品形态 | **人机协同**：微信客服（KF）保留 AI 全自动接待（双轨制）；侧边栏 Copilot 出话术/卡片建议，一键发送由销售在企微客户端内逐条确认（D9） |
| 租户形态 | **单实例售卖**：每商家一套部署，不做多租户 SaaS                                                                                      |
| 管理后台 | **admin 即商家端**，清除脚手架/平台运营痕迹                                                                                          |
| 支付路径 | **小程序 JSAPI 为唯一收款路径**（商家普遍无服务号，H5 收银/公众号 OAuth 已砍掉）                                                     |
| 商品形态 | **实物为主**：Address 模型与地址快照在 Phase 1 落地                                                                                  |
| 授权控制 | 暂不做 license，先靠合同约束                                                                                                         |

### 关键技术路线变化

KF 逼单转化从「发 H5 支付链接」改为「**AI 建单 → 发企微小程序卡片 → 顾客进小程序完成支付**」。所有支付收敛到小程序 JSAPI。风险项：企微客服发小程序卡片需实测验证（spike 脚本已备好：`apps/api/scripts/spike-kf-miniprogram.ts`）。

**2026-09-08 方向修订**：企微侧边栏 AI Copilot 确立为核心产品形态（PRD 与实施修订见 `docs/archive/prd-copilot.md`）。关键约束：企微 API 无法读取会话消息，侧边栏上下文源 = 自有 DB 的 KF 会话记录（`ConversationMessage` 已全量入库）；企微好友私聊 V1 只给画像不给对话上下文。侧边栏载体 = 原生聊天工具栏 H5（JS-SDK `getCurExternalContact`），Chrome 扩展移出 V1。

## 二、总体路线

```
Phase 0    收尾提交（未提交变更验证+分组提交+CI基线修复）            ✅ 已完成
Phase 1    小程序商城 + 支付闭环 + 商家化基础                        ✅ 已完成（2026-09-23 收尾三件套落地，验收标准全过）
Phase 2    企微侧边栏 AI Copilot（壳→AI生成→知识库RAG→动态卡片）     ✅ 全部完成（09-23：M1/M2/M3/M4 落地，F2 转人工已落地）
Phase 2.5  积分会员终端 + 生命周期任务引擎                            🔨 M5 积分商城已提前落地（09-21）；M6 任务引擎已落地（09-24）；余核销/微额支付 + 缺口包
Phase 3    社群运营 + 会话存档评估（企微好友私聊上下文）              未开始（后移；漏斗起点 LandingPageView 已埋）
营销获客   landing 官网（如故 Remo）+ 转化埋点                        🔨 2026-09-21 启动（计划外新增轨道，见下文）
```

> **命名消歧**：本文件的 M1-M6 为 **Phase 里程碑**（均已落地/在册）；`vision.md` §20 的 M0-M3 为**愿景里程碑**（M0 对齐 / M1 MVP / M2 服务 / M3 规模化），两者不同体系。愿景里程碑的「M1 MVP」大体对应本文件 Phase 1+2（已落）+ Phase 2.5 的缺口任务（下表）。

### 🎯 愿景对齐：MVP 五步骤现状与缺口（对照 mvp.md，2026-09-24）

mvp.md 定义了 MVP 的五步骤闭环与北极星指标。现状对照（✅ 已落地 / 🔨 缺口）：

> 五步骤与 B 端上线指南的逐项缺口明细已迁至 [backlog.md](./product/backlog.md)（MVP 缺口包 7 项）；V2 演进方向见 `docs/product/prd.md` §三点五「愿景对齐」表。

---

## 三、Phase 1 任务进度

### ✅ 已完成

| 任务                   | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 关键产物                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 0. 收尾提交            | 未提交的商品/订单变更验证、分组提交；CI 基线修复（lint error、miniapp 坏测试基建、prettier/eslint 风格战争终结）                                                                                                                                                                                                                                                                                                                                                                                                                | 4 组提交全推送，CI lint/test 转绿                                                    |
| 1.3 支付单位统一       | `wechat-pay` 的 `createOrder`/`refund` 直接收「分」，与 `Order.*Fen` 对齐                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `wechat-pay.service.ts`                                                              |
| 1.4 数据模型迁移       | `OrderSource` 枚举；`Order` 扩展 `source/userId/addressSnapshot/shipCompany/shipNo/expireAt`，`contactId` 放开可空；新增 `Address` 模型；`User.username/passwordHash` 放开可空（微信顾客静默注册）                                                                                                                                                                                                                                                                                                                              | 迁移 `20260908084247_add_order_source_address_user_nullable`                         |
| 1.4 共享层             | `CreateMiniappOrderSchema`/`ShipOrderSchema`/`Address` schemas、`order:ship` 权限                                                                                                                                                                                                                                                                                                                                                                                                                                               | `infra/shared/src/index.ts`                                                          |
| 1.4 订单号修复         | `WS+yyyyMMdd+6位随机`（去除易混淆字符），唯一冲突重试 ≤3，收敛为 OrderService 单一实现（删除 router 内联复制）                                                                                                                                                                                                                                                                                                                                                                                                                  | `order.service.ts`                                                                   |
| 1.6 支付编排           | `markPaidByOrderNo` 幂等事务：Order→PAID + Contact→CONVERTED + Session→CONVERTED 全链路同步；已 PAID 重复回调幂等返回                                                                                                                                                                                                                                                                                                                                                                                                           | `order.service.ts` + 3 个单元测试                                                    |
| 1.6 退款接线           | admin `refundOrder` 真调微信退款 API（fen 换算），API 失败自动回滚 REFUNDING 状态；退款回调 → `handleRefundCallback`                                                                                                                                                                                                                                                                                                                                                                                                            | `order.router.ts`                                                                    |
| 1.6 发货接口           | `shipOrder` procedure（`order:ship` 权限，PAID→COMPLETED，写 shipCompany/shipNo）                                                                                                                                                                                                                                                                                                                                                                                                                                               | `order.router.ts`                                                                    |
| DI 修复（部分）        | OrderService/WechatPayService 经 `main.ts` 注册进 tRPC 层（仿 `setPrismaService` 模式）                                                                                                                                                                                                                                                                                                                                                                                                                                         | `trpc.ts`/`main.ts`                                                                  |
| 1.9 Dashboard 接真数据 | 删除全部 Mock：接入 `order.getStats`（四统计卡）+ `order.getMany`（最近订单表）；假待办换成快捷入口                                                                                                                                                                                                                                                                                                                                                                                                                             | `DashboardPage.tsx`                                                                  |
| 1.2 admin 遗留摘除     | agents 模块（Dify 遗留）连根移除：菜单/路由/resource/页面文件（API 侧 Phase 2 删）                                                                                                                                                                                                                                                                                                                                                                                                                                              | `App.tsx`/`AdminLayout.tsx`                                                          |
| 1.1 品牌替换（第一波） | 侧边栏与页面 title：OpenCode → weSale 商家工作台                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `AdminLayout.tsx`/`index.html`                                                       |
| Spike 代码             | `uploadTempImage`（封面图→media_id）+ `sendMiniProgram`（小程序卡片，自动补 `.html` 后缀）+ 实测脚本                                                                                                                                                                                                                                                                                                                                                                                                                            | `kf-api.service.ts`/`wecom-api.service.ts`/`scripts/spike-kf-miniprogram.ts`         |
| 1.8 KF 逼单真实化      | 假支付链接下线：AI 意图 → 建 PENDING 单（source=KF_SESSION）→ 发真实小程序卡片（spike errcode=0）；入账复用 `markPaidByOrderNo` 幂等编排                                                                                                                                                                                                                                                                                                                                                                                        | `kf.service.ts`（c5c6891，2026-09-09 核对）                                          |
| 1.5 mall REST（后端）  | `/api/mall`：地址 CRUD（默认地址唯一、软删除、userId 数据隔离）+ 下单（委托 `createMiniappOrder`）+ 订单分页/详情 + JSAPI prepay；**支付回调闭环**：回调接 `markPaidByOrderNo`（金额不符拒入账）+ 退款回调接 `handleRefundCallback`；15 个单测                                                                                                                                                                                                                                                                                  | `modules/mall/`、`payment.controller.ts`、`order.service.ts`（2026-09-09）           |
| 1.2 DI 修复（另一半）  | wechat-kf/wecom router 模块级 `new` 移除，统一走 trpc setter 注册（`setWechatKfApiService`/`setWecomApiService` + main.ts 注入）                                                                                                                                                                                                                                                                                                                                                                                                | `trpc.ts`/`main.ts`/两个 router（2026-09-09）                                        |
| 回调可观测性           | 核对结论：无需修改——`handleCallbackAndSync` 内部已有 try/catch 错误日志（kf.service.ts:204），controller 侧 `.catch` 也在（kf.controller.ts:109）                                                                                                                                                                                                                                                                                                                                                                               | 2026-09-09 核对                                                                      |
| 1.7 小程序商城页面     | 商城首页（商品列表）/商品详情/订单确认/订单列表/支付结果/地址管理（列表+编辑）+ `src/api/mall.ts`；App.vue 微信静默登录（卡片落地前置，失败静默降级）；**KF 卡片落地页 `pages/order/confirm/index?orderNo=`**——配合后端新增领取端点 `POST /mall/orders/:orderNo/claim`（PENDING 无主单绑定当前用户，幂等）；11 个死页面注册清除（`pages.config.ts` 源头清理 + 删除脏 `pages.json` 重新生成，14 页全真实）；tsconfig 移除未安装的 `vitest-environment-uniapp/types`，业务代码 vue-tsc 归零（vite.config 栈深度为遗留依赖治理项） | `pages/`、`api/mall.ts`、`App.vue`、`pages.config.ts`、mall claim 端点（2026-09-09） |

### 🔨 进行中 / 待办

| 任务                   | 状态                        | 说明                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spike 实测**         | ✅ 已通过                   | 2026-09-08 实测：小程序卡片下发 errcode=0，点击卡片正常打开小程序，企微无需额外关联配置                                                                                                                                                                                                                                                   |
| **1.5 / 1.2 / 1.7**    | ✅ 已完成                   | 2026-09-09 落地：mall REST + 支付闭环、DI 修复、小程序商城页面（含 KF 卡片落地页），详见已完成表                                                                                                                                                                                                                                          |
| 1.9 系统体检页         | ✅ 已完成（09-22）          | `modules/system/trpc/system.router.ts`：基于 SETTING_GROUPS 逐字段存在性检查（必填/可选区分，值不回传）+ DB/Redis 连通 + 跨字段约束（支付 AppID 一致性、支付密钥、LLM 就绪、https、侧边栏白名单）；admin「系统体检」页（`/system`，挂 `menu:settings` 权限）；`SettingFieldDef` 新增 `optional` 标记                                      |
| 1.10 部署文档          | ✅ 已完成（09-22 核对补缺） | `deployment.md`（部署后清单接入体检页+平台参数）、`env-configuration-guide.md`（配置优先级、支付 appid 约束、MINIAPP_APPID、LLM 段）、`.env.example`（头部优先级说明 + MINIAPP_APPID）                                                                                                                                                    |
| 1.1 品牌替换（第二波） | ✅ 已完成（09-23）          | 包名 `@opencode/*` → `@wesale/*`（7 个 package.json + 63 文件 import + pnpm install）；界面统一「如故 Remo」（admin 登录页/侧边栏/title、sidebar、miniapp 导航栏；登录页测试账号块改为仅 DEV 显示）；README/README.en/CLAUDE.md/AGENTS.md 重写为产品叙事；miniapp `_todo.vue.bak` 清除；验收：`grep -ri opencode apps/ infra/` src 侧为零 |

> 排期逻辑（2026-09-09 更新）：1.5/1.2/1.7 已完成，Phase 1 主链（浏览 → 下单 → 支付 → KF 卡片落地）端到端打通；剩余 1.9/1.10/1.1 商家化收尾。Phase 1 完成后立即启动 Phase 2 M1（侧边栏壳 + F2/F8 引入层）。PRD v2.0 已定稿（2026-09-09），开放问题拍板结果见 `docs/product/prd.md` 第九节。

### 📌 数据库迁移策略（已落地）

- **CI 只保留质量关卡**：type-check / lint / test / security-audit / build-and-push（`migrate` job 已移除，不再需要 `PROD_DATABASE_URL` secret）
- **迁移在部署时执行**：容器 entrypoint（`apps/api/entrypoint-final.sh`）启动时自动 `prisma migrate deploy`——含 DB 连通预检（5s 快速失败）、三级 Prisma CLI 查找兜底；设 `SKIP_MIGRATION=true` 可跳过迁移
- **sidebar H5 无独立镜像，随 api 镜像发布**（2026-09-28）：Dockerfile.api 构建 `apps/sidebar` 并 COPY 至容器 `/sidebar/dist`，由 main.ts 同域托管于 `/sidebar/`；生产更新随 `docker compose pull api` 生效
- CI 已全绿：type-check ✅ / lint ✅ / test ✅ / security-audit ✅

### 📌 本地调试环境（frp 隧道 + 企微 IP 白名单）

- **回调链路（微信→本地）已通**：`https://wesale.classmaster.cn/api/wechat-kf/callback` → openresty(111.229.4.238, TLS) → frps → frpc（本机 Docker 容器 `frpc`，配置 `~/code/frp/frpc.toml`）→ `host.docker.internal:3000`。实测：curl 探测的请求出现在本地 NestJS 日志中
- **60020 IP 白名单的真实边界（2026-09-08 实测确认）**：`kf/*` 专属 API（send_msg 等）**不受**可信 IP 校验；通用接口（`media/upload`）才校验。规避方式：封面图上传用自建应用 token（`uploadKfTempImage` 已带 kf→自建应用降级）。**无需在企微后台配置 IP**
- 支付回调复用同一域名（`WX_PAY_NOTIFY_URL=https://wesale.classmaster.cn/api/payments/wechat/callback`），端到端支付可在本地开发机验收
- **`.env` 修正记录**：`WX_WORK_KF_OPEN_KFID` 曾是脚手架占位符 `your-open-kfid`，已改为真实客服 ID（主进程不受影响，它从回调消息取 openKfId）
- **可观测性待办**：`handleCallbackAndSync` 的 sync 异常会被 fire-and-forget 吞掉（2026-09-08 17:18 实测静默失败一次），需补 try/catch 错误日志

---

## 四、Phase 2 规划：企微侧边栏 AI Copilot（方向已拍板）

产品定义见 `docs/product/prd.md`（PRD v2.0，SSOT；R1-R6 修订过程存档于 `docs/archive/prd-copilot.md`）。核心约束回顾：上下文源 = 自有 DB 的 KF 会话记录（`ConversationMessage` 已入库）；侧边栏发送 = 销售在企微客户端内逐条手动确认的 `sendChatMessage`（D9，2026-09-09 拍板），严禁无人值守自动发送；Member 第三身份（企微员工 OAuth2）。

### ✅ M1 已落地（2026-09-13 代码侧；09-16 真联调打通）

| 任务               | 内容                                                                                                                                                                                                        | 关键产物                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| schema 四件套      | `Contact` +`userId`(OneID)/`externalUserId`/`tags`/`pointsBalance`/`metadata`；`PointsLedger`（`idempotencyKey` 幂等）；`LiveCode` + `LiveCodeStatus`；`WecomConfig` +`memberUserids` 接待白名单（开放 #5） | 迁移 `20260913043607_...`                            |
| Member 第三身份    | 企微 OAuth2 静默授权 → 白名单校验 → 短期 Member JWT（type=member，2h，无 refresh）；**纯 REST** 新模块 `modules/sidebar/`，零 tRPC 侵入；`MemberJwtGuard` 与 Admin/User 身份面彻底隔离                      | `apps/api/src/modules/sidebar/`                      |
| 侧边栏 H5 壳       | `apps/sidebar`（Vite+React，gzip 64KB）；JS-SDK `ww.config`/`getCurExternalContact`/`sendChatMessage` 封装；画像面板（标签/统计/订单/会话/辅助建议，发送走人工确认）                                        | `apps/sidebar/`                                      |
| F3 OneID 订单归并  | 路径 A：`claimOrder` 反写 `Contact.userId`（仅空写，1:1 不覆盖）→ 画像聚合带出 User 完整订单历史（unionid/phone 归并后置）                                                                                  | `mall.service.ts`                                    |
| 语义标签引擎       | 行为标签实时推导（首购/复购/高客单价/沉睡/品类偏好）+ 渠道标签合并（`Contact.tags` 为 SSOT，企微原生 mark_tags 双写）                                                                                       | `sidebar-tags.service.ts`                            |
| F8 企微封装 + 归因 | `WecomApiService` externalcontact 族（getuserinfo/getExternalContact/mark_tag/add_contact_way/jsapi_ticket）；`change_external_contact` 回调归因分发（活码 state → Contact + autoTags 双写）                | `wecom-api.service.ts`/`external-contact.service.ts` |
| 验证               | 端到端画像 spike（复购/品类标签正确推导）；wecom-api 8 例 + mall OneID 2 例；api 90 tests 全过                                                                                                              | `scripts/spike-sidebar-*.ts`                         |

> ✅ **真联调已完成（09-15/16）**：OAuth、白名单、@wecom/jssdk 双签名鉴权、归因（真实好友 ID 验证 Contact 自动建立）均已实测通过。客户联系事件已做 KfController 兜底分发；sendChatMessage 已在当前客户端验证，PC/移动/Mac 三端差异维持备注。

### ✅ M2 已落地（2026-09-14 代码侧；09-16 真机验证通过）

| 任务           | 内容                                                                                                                    | 关键产物                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| schema         | `IntentCategory` 枚举（与 IntentLevel 强度正交）+ `CopilotStrategy` 枚举 + `SendEvent` 流水表（开放问题 #8）            | 迁移 `20260914023443_...`      |
| 意图与心理状态 | 独立非流式小调用 → `{category, psychology:{anxiety,priceSensitivity,trust}}`，先于策略返回                              | `copilot-llm.service.ts`       |
| 3 策略流式生成 | 纯文本流式（规避 json_object 拖垮 TTFT）+ 3 策略并行 + 单 SSE 多路复用（`strategy` 标签）；`req.on('close')` abort 上游 | `copilot-generate.service.ts`  |
| 端点           | `POST /api/sidebar/analyze`（SSE，MemberJwtGuard）+ `POST /api/sidebar/send/record`                                     | `sidebar-client.controller.ts` |
| 前端           | `useCopilotStream` + `CopilotPanel`（意图/心理状态 + 3 策略卡片 + 发送/复制）；发送成功上报采纳率                       | `apps/sidebar/src/`            |
| 验证           | SSE 事件序列实测（intent → 3 策略并行 → done）；发送落库；api 97 tests 全过                                             | —                              |

### ✅ 真联调打通 + M4-lite + 粘贴对话资产化（2026-09-15/16，企微真实环境全链路验证）

| 任务                           | 内容                                                                                                                                                                                                                                                                                              | 关键产物                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 同域托管                       | 后端 NestJS 托管 `apps/sidebar/dist` 于 `/sidebar/`（复用 frp 隧道）；index.html 禁缓存                                                                                                                                                                                                           | `main.ts`                               |
| JS-SDK 修复链（真联调 5 连修） | 全局对象 `wx`（非 ww）；`wx.config` 字段 `appId`（非 corpid，否则企业上下文未绑定）；agentConfig 签名需 **agent_config ticket**（`type=agent_config`，与企业 jsapi_ticket 不可混用）；**http 未解包 envelope 致 corpid 恒 undefined（根因）**；access_token 缓存 key 加 secret 指纹（多应用串用） | `useWxAgent`/`wecom-api`/`sidebar-auth` |
| SDK 迁移                       | 弃用旧 `wx.config`/`wx.agentConfig` 链路，迁移官方 **@wecom/jssdk `ww.register`**（企业/应用双签名工厂 + onXxx 回调）                                                                                                                                                                             | `useWxAgent`                            |
| 真机全链路验证                 | OAuth→白名单→register 双鉴权→getCurExternalContact→画像（OneID 订单+标签）→3 策略流式→发送→采纳率上报，全部在企微聊天工具栏真实通过                                                                                                                                                               | —                                       |
| 粘贴对话（M2 增强）            | 私聊不开放的合规替代：侧边栏粘贴框→意图/心理/三策略；实测粘贴"易碎"→ SAFETY_CONCERN + 焦虑 0.75 + 三策略围绕破损包赔                                                                                                                                                                              | `CopilotPanel`/analyze                  |
| 粘贴对话资产化                 | `PastedConversation` 表落库 + 意图回填 + **意图自动写 Contact.tags**（身份标签闭环）+ 合并进"最近会话"展示                                                                                                                                                                                        | 迁移 `20260916045048`                   |
| M4-lite 产品卡片               | 在售商品列表 + 封面上传 thumb_media_id（缓存 2.5d）+ `ww.sendChatMessage(miniprogram)` + 上报；跳转商品详情页                                                                                                                                                                                     | `sidebar-products.service`              |
| 归因修复                       | 客户联系事件打到客服 endpoint 被忽略 → KfController 兜底分发；真实好友 ID 验证 Contact 自动建立+关联                                                                                                                                                                                              | `kf.controller`/`spike-attribution`     |
| 遗留待办                       | `.env MINIAPP_APPID` 更新为正式 appid；意图分类偶发空响应（加重试）；mock 数据清理；`LLM_API_KEY` 轮换；客户联系回调 URL 规范化（可选）                                                                                                                                                           | —                                       |

### ✅ KF 转人工（F2）+ 员工模块 + Settings DB 化（2026-09-17~09-22）

| 任务                    | 内容                                                                                                                                                                 | 关键产物                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| F2 转人工               | escalation 触发或会话 ≥3 轮自动推企微员工名片引导转人工；service_state 迁移失败不阻塞自动回复；business_card 不支持场景降级活码 QR 图片（get_contact_way POST 修复） | `kf.service.ts`（c34417a 等 09-17 五连提交）  |
| Employee 员工模块       | `Employee` 模型（wecomUserid 唯一、活码 QR lazy 生成缓存、contactWayConfigId）+ admin 员工管理页 + **企微通讯录同步** + QR 生成失败 5 分钟退避重试                   | `modules/employee/` + 迁移/权限 seed（09-22） |
| miniapp 顾问页          | staff advisors 页 + 智能客服入口（员工不可用自动 fallback KF）+ 页面间距/返回修复                                                                                    | `pages/staff/`（09-22）                       |
| Settings 平台设置 DB 化 | `SystemSetting` 表 + hot reload + admin 设置页；JWT dev fallback secret 统一 + 生产拒绝弱 secret                                                                     | `modules/settings/`（a4063ff/3c682d4，09-21） |
| KF 细节加固             | 人工客服可配置；孤儿活码回滚                                                                                                                                         | efe3851（09-21）                              |

> 对 M3 的影响：`Setting` 配置 DB 化（Persona/欢迎语）的存储层已由 settings 模块备好，M3 剩余 = `KnowledgeNode` + admin CRUD + pgvector 检索注入。

| 里程碑                    | 任务                                                                                                                                                                                                                                                                                                                                                                                        | 说明                                                                                                                       | 依赖     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- |
| M1 侧边栏壳               | `apps/sidebar` H5 + 企微 OAuth2 + JS-SDK `getCurExternalContact` + `sendChatMessage` 发送 spike（text/小程序卡片，三端行为实测）+ 画像只读页 + Member JWT 第三身份 + F8 活码获客（admin：`add_contact_way` 活码管理 + state 归因 + 自动标签，可与侧边栏并行）                                                                                                                               | 端到端打通企微侧边栏整链路（风险最高，先做 spike）；含 `Contact.userId` 关联 + 画像聚合 API；活码与 F2 共用归因回调（D10） | 无       |
| M2 AI 生成                | 意图识别 + 3 策略流式生成 + 一键发送（`sendChatMessage`）+ 复制兜底 + 发送事件上报                                                                                                                                                                                                                                                                                                          | 基于 `ConversationMessage` 上下文；TTFT ≤1.5s（流式 + 3 策略并行）；发送流水存储见 PRD 开放问题 #8                         | M1       |
| ✅ M3 知识库 RAG（09-23） | `KnowledgeNode` 模型 + admin CRUD + 检索注入完成。**路线调整：未用 pgvector**（本地/生产 DB 装扩展成本高），改为应用层内存检索——向量存 Text 列，关键词 2-gram + 余弦加权融合；**Embedding 多 provider 可配置**（EMBEDDING\_\* 全 optional）：配了即双轨，未配纯关键词；注入 Copilot 3 策略（与意图分类并行保 TTFT）+ KF buildSystemPrompt；admin 知识库页 + 重建索引按钮                    | spike 实测三类节点检索正确（0-7ms）；133 tests 全绿；待商家配真实 EMBEDDING provider 后真机复验                            | M1/M2    |
| ✅ M4 专属兑换卡（09-23） | `CouponTemplate`（卡种：绑商品/总量/有效期）+ `Coupon`（一次性 token 实例，绑 contactId）+ `OrderSource.COUPON_REDEEM` 0 元 PAID 建单。侧边栏 CopilotPanel 发卡（D9 红线内人工确认）；miniapp 落地页 `pages/coupon/redeem`（登录竞态兜底+地址复用+状态分支）；核销事务=原子抢占（防重复/过期）+ OneID 反写。**抵扣券（满减/折扣）明确不做**——需拆 totalAmountFen 语义侵入支付链路，二期再议 | curl 端到端全通：发卡→详情→兑换→防重→OneID 反写；133 tests 全绿                                                            | M1/M2/M3 |
| ✅ 顺手项（09-22/23）     | agents/Dify 全删完成：API agents 模块 + `Agent` 模型 + tRPC 注册 + miniapp `pages/agents/` ×2 + `api/agents.ts` + 权限/seed（迁移 `20260922133520_remove_dify_agent`，seed 加幂等权限清理）                                                                                                                                                                                                 | admin 侧 09-08 已清，API+miniapp 侧 09-23 清零                                                                             | 无       |

### Phase 2 验收标准

1. 侧边栏在企微聊天工具栏打开，正确显示当前客户画像（积分、标签、最近会话摘要）
2. 点击「分析」→ 3 策略流式生成，TTFT ≤1.5s、完整 ≤4s
3. 知识库条目可被检索并实际影响生成结果
4. **风控红线**：话术/产品卡片经 `sendChatMessage` 一键发送成功（销售在客户端内逐条确认）；系统中无任何绕过手动确认的静默/定时/批量自动发送逻辑（代码审查项）
5. Member 身份无法访问 admin 路由与数据面
6. F8 活码：物料扫码添加好友 → Contact 渠道来源 + 自动标签生效，侧边栏画像可见渠道来源

## 营销获客线（计划外新增轨道，2026-09-21 启动）

服务「单实例售卖」的商家获客：对外官网 + 转化埋点。此轨道不在原 Phase 规划内，09-21 起并行推进。

| 任务                | 内容                                                                                                                                           | 关键产物                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `apps/landing` 官网 | Next.js + Tailwind；「先理解、后成交」叙事 → 客户旅程重构 → 纸面编辑风 → **品牌定为「如故 Remo」** + /solutions 行业场景页                     | `apps/landing/`（09-21~09-22）     |
| 转化埋点            | `LandingPageView` 表 + `POST /api/landing/track`（path/referrer/utm/IP 哈希/session 派生）                                                     | `modules/landing-track/`（09-22）  |
| CI/部署             | wesale-landing 镜像构建推送；**端口统一约定**（api 3000 / landing 3001 / admin 5173\|8081，dev=容器=宿主机）；redis 跨网络访问修复、ready 事件 | CI + compose（f5bbf99/2f0dc9f 等） |
| 品牌统一（已拍板）  | 对外+管理界面统一「如故 Remo」；npm 包名 `@wesale/*`；repo 目录名保持 weSale                                                                   | 2026-09-23 拍板并落地（1.1）       |

> Phase 3「销售漏斗」的起点（LandingPageView 埋点）已落地；漏斗聚合（→ Session → sendPaymentCard → Order PAID）仍留在 Phase 3。

## 五、Phase 2.5 规划：积分会员终端 + 生命周期任务引擎

> **优先级重排（2026-09-24，愿景/MVP 对齐）**：mvp.md 的五步骤闭环中「步骤 5 复购唤醒」是唯一完全缺失的环节，**M6 任务引擎升为 Phase 2.5 最高优先**；「商家核销（线下提货）」两方案（提货核销 vs 积分补录）已在 09-23 讨论中澄清，提货核销随兑换卡/礼品单后续做，积分补录依赖线下建单后置。

| 里程碑                      | 任务                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 说明                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **✅ M6 任务引擎（09-24）** | `CopilotTask` 模型 + 侧边栏「待跟进」置顶 + AI 复购跟进话术（复用知识库/Copilot 数据面，人工确认发送）已落地。**调度实现调整：未用 BullMQ**（实际未安装，PRD 描述失真），改为履约钩子同步排期（`triggerAt` 固化）+ `@nestjs/schedule` 每小时过期扫描——单实例下更简单可靠。规则 `WHEN Order_Fulfilled IF Offset>0 THEN Schedule(Offset)`：发货完成（PAID→COMPLETED）钩子按 `TASK_REPURCHASE_OFFSET_DAYS`（平台参数 lifecycle 组，默认 35、0 关闭）排期；`[sourceOrderId, taskType]` 唯一幂等；触发后 30 天未处理自动 EXPIRED。侧边栏 3 端点（列表/话术生成/完成忽略）+ `TaskPanel` 置顶组件；话术生成缓存 `payload.suggestText`（force 可重生成）；发送成功自动 DONE + 采纳上报，越权防护（任务归属服务端反查）。端到端已验证：tRPC 发货→任务落库→列表→LLM 话术（真实生成）→缓存→忽略→越权 404；145 tests 全绿 | PRD 2.5；**mvp.md 步骤 5 的载体、MVP 闭环终点**；待企微真机复验 TaskPanel UI |
| MVP 缺口包                  | ① 公域订单库导入（Excel）+ 订单号/手机号核销领积分；② 人设化动态欢迎语（add_friend 监听 → Persona 拼装 → KF 发送）；③ 记忆库雏形（偏好/禁忌写入 + 侧边栏关系摘要卡）；④ 采纳率统计报表；⑤ 积分+微额支付邮费换购                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 对应 mvp.md 步骤 1/2/3/北极星/步骤 4 的缺口，详见「愿景对齐」节              |
| M5 积分终端                 | **已提前落地（09-21）**：积分商城——`Gift`/`MembershipLevel` 模型 + 兑换（`Order.source=POINTS_REDEEM` 复用订单体系，含地址、取消回补积分）+ ledger 流水 + miniapp points 页 + admin 权限/菜单 seed。**剩余**：商家提货核销 API（兑换卡/礼品单，随场景需要）+ 核销/兑换成功页获客助手按钮 + 手机号 AES-256 列级加密                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | PRD 2.4；兑换模型已定为复用 Order 路线                                       |
| 发货履约                    | 小程序订单物流状态展示                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 原 Phase 2 遗留；更完整物流跟踪再评估第三方                                  |

## 六、Phase 3 规划：社群运营 + 私聊上下文

任务明细已迁至 [backlog.md](./product/backlog.md)（Phase 3 节）。此处仅记阶段状态与结论：

- **会话存档**：从「评估项」升为 Phase 3 头号调研项（愿景层级：记忆库/意图引擎的核心数据源）；出合规与成本评估结论再排期。

---

## 七、Phase 1 验收标准（对照用）

1. **小程序自主购买**：微信登录 → 商品列表 → 详情 → 选地址下单 → JSAPI 支付 → 订单 PAID
2. **AI 逼单转化**：客服会话说"怎么买" → AI 建 PENDING 单 + 发小程序卡片 → 小程序内支付 → Order PAID + Contact CONVERTED + session CONVERTED + 确认文案
3. **幂等**：回调重放 3 次状态只变一次且均 ACK；金额不符回调拒入账有告警
4. **退款闭环**：admin 发起退款 → 微信退款成功 → REFUNDED、paidAmountFen 扣减
5. **并发**：并发建 50 单无 orderNo 重复（✅ 单元测试已覆盖）
6. **Dashboard**：admin 首页显示 DB 真实聚合（✅ 已完成）
7. **商家化**：`grep -r opencode apps/ infra/` 仅剩 lock 文件；体检页显示配置状态
8. 小程序 `pages.json` 无死页面；`pnpm type-check`、`/build-all` 通过

---

## 附：关键背景

- **2026-09-27 mock 数据整体切换「皮肤精老刘」人设（演示数据源对齐真实博主素材）**：此前全库 mock 为咖啡茶饮，与产品定位（护肤博主私域运营）脱节。数据口径来自老刘三份真实素材：带货台账（山椒素 ¥308 / 氨甲环酸 ¥288 / 白钻水光套盒 / 丽驻兰 PDRN / 麦角硫因选品中→DRAFT 商品）、积分礼品赞助表（冰锤/洗漱包/小冰箱/注氧仪/刮痧板 5 件，实拍图从 xlsx 内嵌 media 提取）、背景理解报告（话术方法论沉淀为知识库：先判断后推荐 / 最小必要 / 允许不成交 / 红旗就医）。落点：① seed-mall.sql 重写——10 商品（含 DRAFT 选品中样例）+ 7 礼品（补齐此前为空）+ 4 会员等级（补齐此前为空）+ 13 订单（状态×来源矩阵，含 POINTS_REDEEM 积分兑换单）+ 9 条积分流水（1元=1分，balance_after 链路自洽）；② seed-kf.sql 重写——4 位访客会话全换护肤场景（转化成交 / 晒后安全分流逼单 / 黄褐斑口径+比价 / 新人最小方案），王女士 OneID 打通 mock_user_0001；③ 新增 seed-copilot.sql——14 条知识库（ENTITY/POLICY/RECO+DRAFT，含 mainSku/recoSkus 元数据，清掉咖啡 spike 数据）、4 个复购任务（含逾期 PENDING 置顶演示与 suggestText 话术缓存）、5 条 SendEvent 咖啡话术快照替换、员工顾问人设；④ 图片链路——uploads/ 被 gitignore，mock 图片源入库 `prisma/mock-assets/`（776KB），seed-mock.sh 执行后同步到 `apps/api/uploads/mock/`，经 API 静态服务 `localhost:3000/mock/...` 访问；产品图为 SVG 生成统一极简产品卡（qlmanage 渲染），礼品为实拍图。脚本从三份扩为四份幂等 SQL（先删自身 mock 子行再插，商品因真实券模板外键引用改 upsert）。附带发现：schema 无 @map 字段在 DB 为 camelCase（points_ledgers.reasonCode / users."updatedAt"），写 seed SQL 前先查 information_schema。

- **2026-09-27 admin 工作台改版（对齐 PRD §1.3 增长链路）**：旧工作台是 Phase 1「商城后台」视角（纯订单统计 + 静态快捷入口），与产品核心叙事脱节。新版四区信息架构：①今日经营链路（KF 咨询→企微好友→成交→营收，段间转化率 + 累计小字 + 累计复购率）；②今日待办（待发货/待支付/转人工（近 48h，ESCALATED 终态避免累计噪音）/复购跟进（处理入口在企微侧边栏），点击直达带参列表页——`/orders?status=`、`/kf/sessions?state=` 联动筛选）；③AI Copilot 表现（近 30 日话术采纳率 + 40% 目标线 + 策略分布，PRD 北极星首个呈现面，部分承接 MVP 缺口④采纳率报表）；④最近订单。后端新增 `dashboard.getOverview` 聚合端点（`modules/dashboard/`，纯 Prisma 并行聚合，protectedProcedure 只出聚合数字；时间边界由前端传本地时区规避容器 TZ 差异；营收口径=PAID+COMPLETED 且排除 0 元兑换单，比旧版仅 PAID 更准）。落地页统计确认不入工作台（LandingPageView 是如故 Remo 自身获客数据，非商家经营数据）。权限降级：无 `order:read` 隐藏订单模块、无 `menu:kf` 隐藏转人工行。验证：type-check/lint 过、真机截图核对、待办→列表筛选联动实测通过。

- **2026-09-24 M6 任务引擎落地（mvp.md 步骤 5 补齐，MVP 闭环终点）**：`CopilotTask`（contactId/taskType/status/payload/triggerAt，`[sourceOrderId, taskType]` 唯一幂等）+ 发货履约钩子同步排期（`OrderService.shipOrder`，产品名进 payload 供话术个性化）+ 侧边栏「待跟进」置顶（`TaskPanel`：生成话术→发送/复制/换一条/忽略，发送成功自动 DONE + `reportSend` 采纳上报，全程 D9 红线内人工确认）。调度路线与 PRD 不符处已修正：BullMQ 实际未安装，改为 `@nestjs/schedule` 每小时过期扫描（30 天未处理→EXPIRED），单实例下更简单。偏移天数配置进平台参数 `lifecycle` 组（`TASK_REPURCHASE_OFFSET_DAYS`，默认 35、0=关闭，SettingsAwareConfigService 自动 DB 优先）。新增独立 `modules/task/` 领域层（不依赖业务模块，Product 与 Sidebar 共用避免循环依赖）。端到端验证：tRPC 发货→任务落库（35 天后=10-29）→Member API 列表→LLM 真实生成跟进话术（含知识库风格）→缓存/忽略/越权 404；145 tests 全绿、三端 tsc 全过。附带：`taskType` 列名 snake_case 修正迁移（非交互环境手工构造 SQL，migrate deploy 已应用）。**遗留**：TaskPanel 企微真机 UI 复验；偏差记录——dev 演示订单 WS17892761604350/421 已被端到端验证置为 COMPLETED。

- **2026-09-23 M4 专属兑换卡落地（Phase 2 收官）**：产品形态拍板为「绑商品 0 元一次性兑换卡」，**明确不做通用抵扣券**（避免拆 totalAmountFen 原价/实付语义侵入支付核心链路）。链路：admin 卡种管理 → 销售侧边栏定向发卡（contactId 服务端反查，D9 红线内）→ 客户点企微小程序卡片进落地页 → 选地址确认兑换（原子抢占防重/防过期）→ 0 元 PAID 订单进发货流 + OneID 反写。语义：ARCHIVED 停发不停兑；token 定向 1:1 持有即权益。Phase 2 验收标准全项达成，下一步进入 Phase 2.5 剩余（商家核销 API / M6 任务引擎）。

- **2026-09-27 获客增长三页补齐（占位清零）**：① F8 活码管理全生命周期（`livecode` 模块：`WecomApiService` 补 `update_contact_way` 封装；创建/编辑联动企微——改接待成员码面不变、停用 = `del_contact_way` 失败不落库防「假停用」、启用重建换码；无凭证降级纯本地；列表按 `utmSource` 归因统计添加人数；admin `/live-codes` 替换占位）；② 客户标签聚合 + 手动打标（`contactTag` router：`Contact.tags` 内存聚合标签字典（名称/来源/客户数，V1 量级前提）+ `MANUAL` 来源打标/移除（仅手动可移除，行为标签重推语义保留）+ 标签维度客户列表与批量移除；入口在 `/customer-tags` 与客户管理行操作；企微 mark_tags 双写仍限带 tagId 的自动标签，`add_corp_tag` 兜底为既有缺口）；③ 推荐话术策略效果看板（`dashboard.getStrategyStats`/`listSendEvents`，30 日滚动强采纳口径与工作台一致；`/copilot` 替换占位）。`PlaceholderPage` 组件退役；seed 补 `contacttag:read/write`。**附带发现（未修）**：`EmployeeService`/`AdminService` 的 `BaseService<'Employee'/'Admin'>` 泛型为 PascalCase，而 Prisma delegate 属性是 camelCase（`prisma.employee`），这两个 service 内 `this.model` 调用会 undefined（对比正常子类均为 camelCase 泛型）。

- **2026-09-23 M3 知识库 RAG 落地**：`KnowledgeNode`（ENTITY/POLICY/RECO）+ 应用层内存检索（未用 pgvector：本地 postgres 18 个人共用容器与 1Panel 生产库均不宜装扩展；向量存 Text 列 + 内存余弦，单商家数百条毫秒级）+ **Embedding 多 provider 抽象**（EMBEDDING_API_URL/KEY/MODEL/DIM 全 optional，配了即关键词+向量双轨，未配纯关键词——用户拍板的「可配置模式」，仿 FileStorageService 策略模式）；注入 Copilot 3 策略 prompt（检索与意图分类并行保 TTFT）与 KF buildSystemPrompt；admin 知识库页（/knowledge 替换占位页）+「重建向量索引」；体检页加 embedding 检查。**附带修复**：CI workflow 与 Dockerfile 的 `pnpm --filter @opencode/*` 残留（--filter 静默跳过致 CI test 挂、生产镜像险些出坏产物）。

- **2026-09-23 Phase 1 收尾三件套 + agents 清理**：① agents/Dify 全删（API 模块 + `Agent` 模型 + miniapp `pages/agents/` ×2 + 权限/seed，迁移 `20260922133520_remove_dify_agent`，seed 加幂等权限清理）；② 1.9 系统体检页（`system.report`：DB/Redis 连通 + SETTING_GROUPS 逐字段存在性（`SettingFieldDef` 新增 `optional`，值不回传）+ 跨字段约束检查；admin `/system` 页挂 `menu:settings` 权限）；③ 1.10 部署文档补缺（配置优先级、支付 appid 约束、MINIAPP_APPID、LLM 段、部署后清单接入体检页）；④ 1.1 品牌替换（包名 `@wesale/*`、界面统一「如故 Remo」、README/AGENTS/CLAUDE.md 产品化重写、登录页测试账号仅 DEV 显示）。**Phase 1 全部完成**。

- **2026-09-17~09-22 进展补录（账实对齐）**：① F2 转人工落地（escalation/3 轮推企微员工名片 + 活码 QR 降级），依托新 `Employee` 模块（企微通讯录同步、lazy 活码 QR、admin 管理页、miniapp 顾问页 + KF 入口 fallback）；② 积分商城提前落地（Phase 2.5 M5 大部分）：`Gift`/`MembershipLevel` + 兑换走 `Order.source=POINTS_REDEEM` + miniapp points 页；③ Settings DB 化（`SystemSetting` hot reload + admin 设置页），M3 的配置存储前置已备好；JWT 生产环境拒绝弱 secret；④ 新增营销获客轨道：`apps/landing`（Next.js 官网，品牌「如故 Remo」）+ `LandingPageView` 转化埋点 + landing CI 镜像 + 端口统一约定（api 3000 / landing 3001 / admin 5173|8081）；⑤ 复核发现 miniapp 仍残留 agents Dify 演示页 ×2 与 `_todo.vue.bak`（脚手架痕迹，并入 1.1 清理）。**开放问题**：对外品牌「如故 Remo」与 repo/admin「weSale」的统一，1.1 品牌替换时拍板。

- **2026-09-15/16 M1 真联调打通 + M4-lite + 粘贴对话资产化**：企微聊天工具栏真实环境全链路跑通（OAuth→白名单→@wecom/jssdk 双签名鉴权→定位客户→画像→3 策略流式→发送→采纳率上报）。真联调暴露并修复 5 处：`wx` 全局对象（非 ww）、`wx.config` 字段 `appId`（非 corpid）、agentConfig 需 agent_config ticket（与企业 jsapi_ticket 不可混用）、**http 未解包 envelope（corpid 恒 undefined 的根因）**、access_token 缓存串用；最终迁移官方 `@wecom/jssdk`（ww.register）。新增粘贴对话（私聊不开放的合规替代，资产化进最近会话+意图自动打标）与产品卡片选择发送（M4-lite 提前）。归因 endpoint 错位修复（KfController 兜底分发客户联系事件）。
- **2026-09-14 M2 落地**：侧边栏 AI Copilot 生成——意图分类 + 心理状态 + 3 策略并行流式（纯文本保 TTFT，单 SSE 多路复用 `strategy` 标签）+ 前端流式面板 + 发送上报采纳率。新增 `IntentCategory`/`CopilotStrategy` 枚举 + `SendEvent` 流水表（开放问题 #8）。端到端 SSE 实测通过（intent → 3 策略并行 → done）；`LLM_API_KEY` 已配但认证 401，需更新。
- **2026-09-13 演示蓝本 + M1 地基落地**：与产品对齐端到端演示蓝本（现 `docs/archive/demo-blueprint.md`），拍板四项决策：双路径获客 / 扫码注册即送积分 / 侧边栏含 M2 AI 生成 / 真联调企微。M1 代码侧落地：schema 四件套 + Member 第三身份（纯 REST）+ `apps/sidebar` H5 壳 + **OneID 订单归并（路径 A：`claimOrder` 反写 `Contact.userId`）** + 语义标签引擎 + 企微 externalcontact 封装与回调归因。**核心命题：打通 OneID 能看到顾客完整订单历史，语义标签才准确**；unionid/phone 归并后置。真联调待企微后台前置。
- **2026-09-08 方向修订（Copilot pivot）**：产品形态从全自动销售调整为「销售 Copilot（企微侧边栏）+ 会员积分留存」。三项拍板决策：① KF 自动接待保留（双轨制），侧边栏话术全部人工确认；② V1 仅企微原生侧边栏，Chrome 扩展移出；③ 企微 API 无法读取会话消息，侧边栏上下文源 = 自有 DB 的 KF 会话记录。完整修订记录（R1-R6）见 `docs/archive/prd-copilot.md`
- **2026-09-09 发送红线修订（D9）**：侧边栏放开「一键直接发送」——话术 text + 产品 miniprogram 卡片走企微官方 `sendChatMessage`（销售在企微客户端内逐条手动确认，PC 端需再点发送；非无人值守）；一键复制降级为兜底。P1 红线改写为「严禁静默/定时/批量自动发送」，依据见 `docs/product/prd.md` D4/D9
- **2026-09-09 引入路径补充（F8/D10）**：企微好友引入 = KF 会话引导（F2）+ 活码扫码（F8，admin 生成带 state 渠道参数的「联系我」码，投放包裹卡/门店/广告）双路径，共用归因回调按 state 分流；自动打标签双写（企微原生 mark_tags + `Contact.tags`）。见 `docs/product/prd.md` D10/F8
- 原 PRD（`docs/product/prd.md`，"产品卖自己"）与实施计划（`docs/archive/implementation-plan.md` v5.1）描述的是转型前的自营定位；本文件取代其方向性内容
- 枚举规范以 `infra/database/CLAUDE.md` 为准（**Prisma enum + `/enum-sync`**），根 CLAUDE.md 的"无 enum"描述已过时
- 已知遗留：miniapp vite 7/5 双版本类型冲突（type-check 报 excessive stack depth）——Phase 1 依赖治理时统一
- 商家部署约束：`WX_PAY_APP_ID` 必须等于小程序 appid；`MINIAPP_APPID` 供企微发卡片使用
