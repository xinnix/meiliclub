# 商户进件方案（门店/经销商 → 微信支付特约商户）

> 2026-12-04 方案拍板并落地。目标：门店/经销商在 staffapp（手机端）提交营业执照等资料，
> 经 meiliclub 对接微信支付服务商「特约商户进件」接口（apply4sub），开通收款商户号；
> 商户主数据存 meiliclub。这是 M6/A-P7「真实资金分账」的第一块基建。

## 0. 拍板结论（2026-12-04，推荐项全采纳）

| #   | 问题             | 结论                                                                                                                                                                      |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 通道策略         | **直连与服务商并存**：品牌自营商城订单继续走现有直连（`WX_PAY_MCH_ID`），门店/经销商收款走服务商模式（`WX_PAY_SP_*`），存量零风险                                         |
| 2   | 敏感证照信息存储 | **meiliclub 应用层 AES-256-GCM 加密保留**（驳回重提要回显原资料），admin/staffapp 全链路只给掩码；密钥走 env `MERCHANT_SENSITIVE_KEY`（生产必配、配置后不可变更）         |
| 3   | 进件主体粒度     | **Store 与 Dealer 都可 1:1 进件**（`Merchant.ownerType`），同一经销商多门店逐店进件                                                                                       |
| 4   | 提交策略         | **直透传微信**（驳回有逐项 `audit_detail`，可改后重提），不加 admin 预审闸门                                                                                              |
| 5   | mono 侧同步      | **一期不同步**商户信息给一物一码，后续按需扩 open-mall 契约                                                                                                               |
| 6   | 前置线下条件     | 需要确认罗丽芬的**普通服务商商户号**（与直连号不是同一个号）、进件+分账产品权限、结算规则 `settlement_id`（美妆零售类目）——三件都是硬前置，未配置时进件提交会被服务端拒绝 |

## 1. 现状背景（2026-12-04 调查）

- 现有支付 `apps/api/src/modules/payment/services/wechat-pay.service.ts` 是**单商户号直连**（JSAPI 下单/回调/退款/关单俱全，配置经 SystemSetting 热更新）。全仓原本无 `sp_mchid`/进件/分账概念，服务商模式只出现在规划文档（A-P7，另立待定）。
- 组织树现成且是**一物一码同步缓存**：`Store`（门店，`externalId` = dealer_dealer.id）、`Dealer`（经销商缓存）、`StaffAccount`（staffapp 影子账户，自带 `scope` HQ/DEALER/STORE/SELF + `dealerId`）。商户支付身份是本仓原生新层，挂这两棵树。
- staffapp（luolifen-mono `staffapp/`，cool-uni 8.0「罗丽芬经销商助手」）已有「员工票换会话 + Bearer 请求 `{mallBaseUrl}/api/staff/**`」链路（`cool/service/mall.ts`），但原本没有向 meiliclub 传文件的能力。

## 2. 微信侧机制（实施要点）

- **提交申请单** `POST /v3/applyment4sub/applyment/`：`business_code`（全局唯一，每张新单新编号）+ `contact_info`（超管）+ `subject_info`（执照/证件/受益人）+ `business_info`（经营场景）+ `settlement_info` + `bank_account_info`。不支持小微个人进件。
- **敏感字段加密**：姓名/证件号/手机/邮箱/卡号须 RSAES-OAEP-SHA1 加密（`Rsa.encrypt` + 显式 OAEP padding），请求带 `Wechatpay-Serial` 头（公钥 ID 或平台证书序列号）。
- **证照图片**：先传 `POST /v3/merchant/media/upload` 换 MediaID（multipart；签名主体为 meta JSON——wechatpay-axios-plugin 的 `config.meta` 约定）。
- **状态机**：`CHECKING → ACCOUNT_NEED_VERIFY（法人扫码 legal_validation_url 或汇款 account_validation）→ AUDITING → REJECTED（audit_detail 逐项驳回）/ NEED_SIGN（sign_url 超管本人微信扫码签约）→ FINISH（sub_mchid 落地）/ FROZEN / CANCELED`。
  - 默认 `contact_type=LEGAL`（超管=法定代表人）→ 个体户/企业均**免汇款账户验证**。
  - 签约链接是微信域 H5，小程序 webview 配不了业务域名 → 引导「复制链接，微信打开」。
- **查询**：`GET /v3/apply4sub/sub-merchants/{applyment_id}`（注意：官方文档站该章混有电商收付通路径 `/v3/ecommerce/applyments/...`，以 apply4sub 章节为准）。查单是状态同步的唯一真相源，回调报文只用于定位。
- **分账**（本期只铺轨）：服务商平台开通分账产品 + 子商户授权（线下）→ `POST /v3/profitsharing/receivers/add`（品牌 mchid 为接收方，`MERCHANT_ID` 类型 + `relation_type`）→ 支付下单带分账标记 → 分账执行（二期引擎）。

## 3. 数据模型（schema.prisma，两张新表）

- `Merchant`（`merchants`）：进件主体 1:1 挂 `Store`/`Dealer`（`ownerType` + 二选一 unique 外键）；`subMchid`、`applyState/signState`（微信状态镜像）、`profitSharingStatus`（NONE/RECEIVER_ADDED/AUTHORIZED）、`activeApplymentId`。
- `MerchantApplyment`（`merchant_applyments`）：申请单台账（驳回重提=新 business_code 新单）；`form` Json 分节存表单（**敏感字段 AES-GCM 密文**，格式 `v1.iv.ct.tag`）、`mediaRefs` Json（本方附件 ↔ 微信 MediaID，重提不重传）、`auditDetail`/`accountValidation`（含 `legal_validation_url`）、`signUrl/signState`。
- 同一主体同时最多一张进行中申请单（微信重入限制）；`REJECTED/FROZEN/CANCELED/FINISH` 为终态，终态后允许开新单。

迁移：`20261204052001_add_merchant_applyment`、`add_applyment_sign_state`（本地已应用）。

## 4. 后端（apps/api/src/modules/merchant/）

| 文件                                   | 职责                                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/wechat-applyment.service.ts` | 服务商 API 网关（`WX_PAY_SP_*` 独立凭据集，SystemSetting 热更新；与直连实例互不复用）：加密、媒体上传、提交、查单、分账接收方、回调解密、平台证书自动下载（复用直连的鸡生蛋处理） |
| `services/merchant.service.ts`         | 资格解析（scope→主体）、草稿、提交、状态同步（查单为真相源）、掩码视图、admin 台账/分账接收方；每 30 分钟兜底 Cron（未配置时静默跳过）                                            |
| `services/sensitive-crypto.util.ts`    | 表单敏感字段 AES-256-GCM（应用层，密钥 env）+ 掩码工具                                                                                                                            |
| `rest/staff-merchant.controller.ts`    | staffapp 端（StaffJwtGuard）：`GET my`、`PUT my/form`、`POST my/submit`、`GET my/applyment`、`POST my/sync`、`POST media`（证照上传，落 `merchant-apply/`）                       |
| `rest/merchant-notify.controller.ts`   | `POST /api/merchants/wechat/applyment-notify`（微信回调；解密+定位+查单同步）                                                                                                     |
| `trpc/merchant.router.ts`              | admin：`getMany/getOne`（`merchant:read`）、`sync/addReceiver`（`merchant:manage`）、`status`（配置自检）                                                                         |

要点：

- **掩码合并规则**：接口只回掩码（手机 `138****5678`、证件号前4后2等）；staffapp 回传掩码值（含 `*`）时服务端沿用已存密文，明文才重新加密——驳回重提不用重填敏感字段。
- **结算规则**：表单留空则回落系统参数 `MERCHANT_SETTLEMENT_ID`/`MERCHANT_QUALIFICATION_TYPE`，两者都缺时拒绝提交。
- **经营场景**：一期只声明 `SALES_SCENES_MINI_PROGRAM`（品牌小程序 appid 取 `WX_PAY_APP_ID` + 小程序截图），避开线下场所的行政区划代码采集；STORE 场景后续按需加。
- 回调与支付回调同口径：只做 AES-GCM 解密（TLS+密钥隐式认证），未验签。
- 权限 seed：`merchant:read/manage` 已入 `seed-base.sql` §7（幂等）并应用到本地库；`getMany` 输入与 dataProvider 标准路径契约对齐（where 翻译：`name contains`→门店/经销商/简称模糊，`applyState` 直传）。

## 5. admin 端

- 「交易」组新增 **商户进件**（`/merchants`，`IdcardOutlined` 图标已入 AdminLayout iconMap）。
- 台账：主体/简称/申请状态/特约商户号/分账接收方；行操作：详情、同步（manage）、分账接收方（manage）。
- 详情抽屉：申请单历史逐张展示（状态、business_code、驳回原因、汇款验证信息、签约链接可复制、脱敏表单摘要）。
- 「平台参数 → 微信支付（服务商）」新组：`WX_PAY_SP_*` + 结算规则/行业类目 + 品牌商户全称；进件回调 URL 自动派生。

## 6. staffapp 端（luolifen-mono `staffapp/`）

- `cool/service/mall.ts`：`mallRequest` 支持显式 `method`（PUT）；新增商户进件 API 段（`mallMerchantMy/SaveForm/Submit/Applyment/Sync/UploadMedia/PickUpload`，`unwrapMallBody` 已导出）。
- 分包 `pages/merchant/`：
  - `apply.vue`：7 步向导（主体→执照→证件+受益人→账户→场景→超管→确认），每步校验+自动存草稿；自定义 `components/image-picker.vue`（选图直传商城，与 cool-ui 的 mono 上传管线分离）。
  - `progress.vue`：状态时间线 + 分状态动作卡（法人验证/汇款验证/签约链接复制、驳回原因+重提入口、FINISH 展示商户号）。
  - 工作台入口「商户进件」（按 mall_session scope 过滤 HQ/SELF，页面内资格兜底）。
- 已编译验证：`pnpm run build:mp-weixin` 通过。

## 7. 分期边界

- **本期（已落地）**：进件全链路 + 台账 + receiver 预配置动作。
- **二期（另立，对应 A-P7 剩余）**：按归属路由收款（sp 下单）、分账订单执行/比例配置/回退/对账单（与 A-P6 记账分账并轨）、admin 代录表单、STORE 线下场所场景、OCR 证照识别、mono 侧商户信息契约。
- **未做已知项**：admin 一期无代录表单（staffapp 为唯一发起入口）；sign_url 未做二维码（复制链接即可用）。

## 8. 上线检查单

1. 商户平台核对服务商资质（普通服务商 + 特约商户进件 + 服务商分账产品）。
2. 后台「平台参数 → 微信支付（服务商）」填全套 `WX_PAY_SP_*` + 结算规则/行业类目 + 品牌商户全称。
3. env 配 `MERCHANT_SENSITIVE_KEY`（≥32 字符，配置后不可变更）。
4. 公网回调可达：`{PUBLIC_API_URL}/api/merchants/wechat/applyment-notify`（平台参数自动派生项）。
5. 用一个真实门店走通：提交 → 驳回重提 → 账户验证 → 签约 → FINISH → receiver add。
