# 罗丽芬一物一码开放通道 · 契约与实施清单

> 2026-11-30 定稿并实施（mall 侧 P1+P2）。机器可读契约的**唯一真理源**是
> `infra/shared/src/itemcode/open-mall-contract.ts`（zod schema + 类型 + 示例数据，唯一依赖 zod，
> 可整文件拷贝到 luolifen-mono）。本文件是人读版协议说明 + **mono 侧（P3）实施清单**。
> 设计出处：`docs/itemcode-mall-plan.md` §6.1/§6.2；拍板记录见文末。

## 1. 通道协议

- **方向**：商城（meiliclub）→ 一物一码（luolifen-mono），服务端对服务端，唯一通道（铁律 2）。
- **前缀**：`/open/mall/*`（新命名空间，与现有 `/open/itemcode/*` 产线接口分开治理）。
- **签名头**：`X-App-Id` / `X-Timestamp`（unix 秒，±5 分钟窗）/ `X-Nonce`（10 分钟内不可重复）/ `X-Sign`；另加 `X-Request-Id` 仅做链路追踪，**不参与签名**。
- **签名算法**（与定制方案 §6.1 逐字一致）：

  ```
  X-Sign = HMAC_SHA256(secret, appId + "\n" + timestamp + "\n" + nonce + "\n" + SHA256(rawBody))
  ```

  hex 小写；无 body（GET）时对空串取 SHA256（`e3b0c442…7852b855`）。

- **签名即发送**：`JSON.stringify` 只做一次，同一字符串既参与签名又作为 HTTP body。实现参考
  `apps/api/src/modules/itemcode/services/itemcode-client.service.ts`（含固定向量单测）。
- **nonce 防重放存储**：mono 侧用 **MySQL 表唯一索引 `(app_id, nonce)`** + TTL 清理（多实例/重启安全；
  不用进程内存）。
- **凭据**：一品牌一套，绑定品牌；**独立凭据表**（2026-11-30 用户拍板，不用 `brand_conf` 加列——
  它的 `appId/secret` 字段已被小程序凭据占用）。所有响应的数据范围恒等于凭据品牌。
- **错误语义**：HTTP 状态码 + 结构化 body。

  | 状态        | 错误码                                                              | 含义                            |
  | ----------- | ------------------------------------------------------------------- | ------------------------------- |
  | 401         | `SIGN_INVALID` / `SIGN_EXPIRED` / `NONCE_REUSED` / `UNKNOWN_APP_ID` | 签名/时间戳/nonce/凭据          |
  | 403         | `BRAND_MISMATCH`                                                    | 码的品牌 ≠ 凭据品牌             |
  | 409         | `CLAIMED_BY_OTHER` / `ALREADY_SOLD` / `EXPIRED` / `QUALITY_ISSUE`   | 核销业务冲突                    |
  | 404         | `NOT_FOUND`                                                         | 码不存在等                      |
  | 422/429/500 | —                                                                   | 参数/限流/内部（body 结构同上） |

  ```json
  { "error": { "code": "CLAIMED_BY_OTHER", "message": "该码已被其他会员领取" } }
  ```

## 2. 接口清单（7 端点 + 1 入站通知）

| 端点                                               | 方法 | 作用     | 关键点                                                                                                                                            |
| -------------------------------------------------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/open/mall/dict/dealers` `…/experts` `…/products` | GET  | 字典分页 | 排序恒为 `(updateTime asc, id asc)`；`updatedSince`+`cursorId` 游标（平手-break）；`hasMore` 翻页；不带 `updatedSince` 即全量遍历；按凭据品牌过滤 |
| `/open/mall/code/inspect`                          | POST | 查码品牌 | **只解密，不写验真流水**（枢纽品牌路由用）；禁止复用 `verifyCode()` 实现                                                                          |
| `/open/mall/code/verify`                           | POST | 验真     | 写验真流水、触发窜货预警；返回可否领取及原因                                                                                                      |
| `/open/mall/code/claim`                            | POST | 核销     | 入参带 `claimRequestId` 幂等键：同码重复请求返回同一 `claimId`；冲突走 409 错误码                                                                 |
| `/open/mall/code/claim.get`                        | GET  | 查核销   | 补发与对账；按 `claimRequestId` 或 `claimId` 查                                                                                                   |

字典响应形状（三类同构）：`{ items: [...], hasMore: boolean }`；字段定义与示例数据全部在契约文件的
schema 与 `EXAMPLE_*` 常量里。mall 侧字典缓存表：`channel_dealers` / `stores`(扩展列) /
`channel_store_staff` / `itemcode_products`，同步状态表 `itemcode_sync_cursor`。

**人员主档批 2 可选字段**（均为 optional 向后兼容，旧响应/旧票/旧字典缺省仍合法，两仓同步改）：

- `dict/experts` 每项 `personExtId?: number`（正整数；= mono `user_expert.personId`，为空/未回填时不带）→ 写入
  `channel_store_staff.person_ext_id`；旧字典无该字段时保持原值不动。
- 员工票 `payload.staff.personExtId?: number`（正整数；= mono `staff_staff.personId`，为空/未回填时不带）→
  `StaffSessionService.exchange` 写入 `staff_accounts.person_ext_id`；旧票缺省保持原值。
- `POST /api/open/staff/wecom-session` 响应 `mobile?: string`（企微通讯录手机号，批 3 登录/配对用）。

注：本仓开放字典无 guide 字典（`DICT_ENDPOINTS` 仅 dealers/experts/products）；mono 若新增 guide
字典再随契约同步。meiliclub 三表 `person_ext_id` 可空列见迁移 `20270105120000_person_master_person_ext_id`。

**码段语义**（2026-11-30 钉死）：`code.*` 请求侧的 `code` = 码链接
`https://yima.luolifen.cn/verify/{segment}` 路径末段（AES 加密后的 base64url 密文段），
与现有 `/app/` `verifyCode` 入参一致，中台侧先 `decryptCode` 再查码；**响应里的 `code`
是解密明码**。契约示例请求已改为密文形态（`EXAMPLE_CODE_SEGMENT`）。

### 2.1 入站通知：claim.revoked（中台 → 商城）

- 端点：`POST /api/itemcode/open/claim-revoked`（`MALL_NOTIFY_ENDPOINTS.claimRevoked`），
  载荷 schema `ClaimRevokedEventSchema`（eventId / claimId / code 密文段 / memberRef /
  phone / points / revokeReason / occurredAt）。
- 签名协议与 §1 相同、同一套凭据，**由商城验签**（§6.1 反向实现）；时间窗 ±5 分钟。
  商城入站防重放 = 时间窗 + `eventId` 幂等（收件箱表 `itemcode_inbox_events` 唯一索引）；
  nonce 对称校验随联调补齐。
- 响应语义：`200` = 已接收（processed / duplicate / unmatched 都算——unmatched 是本地
  无对应流水的终态错误，重试无意义，商城落收件箱 FAILED 供后台排查）；`401` = 验签失败；
  `5xx` = 商城处理异常（触发发件箱退避重试）。
- 商城处理：已入账的扣回积分（**允许扣成负数**，2026-11-30 拍板 N6；幂等键 = 撤销事件 id）；
  未入账的（PENDING）直接置撤销终态不扣分。

## 3. mono 侧实施清单（P3，另一会话执行，OpenSpec 提案 `add-open-mall-channel`）

> 建议实现顺序：凭据 → 签名中间件 → 字典端点 → inspect → verify → claim（claim 最险，放最后，
> 前面每步都可独立联调）。字典端点先行为 mall 侧解锁联调。

1. **凭据表**（用户拍板：独立表）
   - 新表 `open_app_credential`：`id`、`brand_id`（唯一）、`app_id`（唯一）、`app_secret`、
     `status`、`remark`、`created_at`/`updated_at`；一条品牌一行。
   - SQL 放 `server/sql/mall_open_channel_<日期>.sql`（mono 无迁移体系，prod 需人工审 SQL + 备份；
     本地 `synchronize:true` 会自动建表）。
   - 后台维护入口：品牌管理页加「开放通道凭据」区块（生成 app_id、重置 secret 展示一次）。
2. **签名中间件**（照 `user/middleware/app.ts` 的 `@Middleware()` 写法，全局注册、路径前缀匹配）
   - 覆盖 `/open/mall/*`（强制）与现有 `/open/itemcode/*`（**先日志模式，产线升级窗口后强制**；
     开发总纲 §6.3 P-4）。
   - 校验链：解析 appId → 查凭据（缓存）→ 时间窗 → nonce 表插入（唯一索引冲突即 `NONCE_REUSED`）→
     重算 HMAC（常数时间比较）→ `ctx.credential = { brandId }`。
   - 模式开关用环境变量（如 `OPEN_MALL_SIGN_MODE=enforce|log|off`），仅作用于 `/open/itemcode/*`。
3. **字典端点**（新薄模块如 `mall`，controller 路径约定出 `/open/mall/dict/*`）
   - dealers：`dealer_dealer` 按 `brandIds` 过滤（凭据品牌，simple-array 用 `FIND_IN_SET`）；
     输出按契约拆 `isStore`，坐标 `coordinates` 数组拆 `latitude/longitude`。
   - experts：`user_expert` 经 `dealerId` → `dealer_dealer.brandIds` 间接过滤品牌；
     `dealerExternalId` = 源端 dealerId。
   - products：`product_product.brandId` 过滤。
   - 游标：`WHERE (update_time > :since OR (update_time = :since AND id > :cursorId))`
     `ORDER BY update_time, id LIMIT :pageSize`；实现时确认 `BaseEntity.updateTime` 的
     varchar 格式与契约 `SOURCE_TIME_PATTERN` 一致。
4. **code.inspect**：解密码（照 `itemcode/service/batch.ts` 的解密路径），只查 `item_code` 归属品牌返回；
   **不写流水、不触发预警**。
5. **code.verify**：复用 `itemcode/service/veritylog.ts#verifyCode` + 领取状态（`getCodeClaimStatus`），
   按契约 `VerifyResult` 形状裁剪返回。
6. **code.claim**（最险）：
   - 把 `user/service/account.ts` 的 `claimBuyPointsInTx`（SERIALIZABLE + `pessimistic_write`，
     约 L1219-1328）拆成「核销段」与「本地加分段」两段；**商城路径只走核销段并复用同一把锁**，
     会员端老路径两段都走（定制方案 §6.3）。
   - 新表 `item_code_claim`：每次核销一行（`claimId`、码值、渠道、`claim_request_id` 幂等键、
     会员标识、手机号、当时积分、状态、品牌）；`claimRequestId` 唯一索引实现幂等。
   - 入参品牌校验：码的品牌 ≠ 凭据品牌 → 403 `BRAND_MISMATCH`（mall 侧还会二次校验）。
7. **code.claim.get**：按幂等键/claimId 查 `item_code_claim`。
8. **claim.revoked 投递**：退货把商城渠道的核销流水置撤销后，经发件箱投递到
   `MALL_NOTIFY_ENDPOINTS.claimRevoked`，载荷照 `ClaimRevokedEventSchema`，
   签名照 §1 反向使用（凭据同一套，`X-Sign` 由中台计算、商城验签）。
9. **测试底座**（mono 首次引入测试，M0/M1 挂账）：签名校验、游标翻页、并发 claim（staging 实测脚本
   ——同码并发只成一笔、重复请求同一 `claimId`）、claim.revoked 投递重试。
10. **staging 部署**（M0 挂账）+ 为 mall 测试实例签发沙箱凭据（罗丽芬配合清单 ②⑤）。

**P3 出口标准**（= 联调闸门）：真签名握手通过；篡改 body / 重放 nonce / 过期时间戳被拒；
dict 数据按凭据品牌隔离；同码并发 claim 唯一；`/open/itemcode/*` 产线接口处于日志模式。

## 4. mall 侧现状（本仓已实现）

| 件                          | 位置                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 契约 SSOT + 示例 + 守护测试 | `infra/shared/src/itemcode/open-mall-contract.ts`（+ `.spec.ts`）                                                                              |
| 平台参数组                  | `settings-catalog.ts` 组 `itemcode`（API 地址 / AppId / AppSecret / 品牌 ID / 开关，默认关）                                                   |
| 签名                        | `apps/api/src/modules/itemcode/services/itemcode-signing.ts`（出站签名 + 入站验签，固定向量测试）                                              |
| 客户端                      | `…/itemcode-client.service.ts`（类型化错误类、幂等 GET 重试一次、claim 不自动重试）                                                            |
| 字典同步                    | `…/itemcode-dict-sync.service.ts` + `schedule/itemcode-dict-sync.schedule.ts`（每小时 :07 增量、02:30 全量）                                   |
| 领取编排（A-P1）            | `…/itemcode-claim.service.ts`（route/verify/claim/postClaim/补发/撤销收件）+ `schedule/itemcode-claim-retry.schedule.ts`（每分钟补发 PENDING） |
| 撤销收件箱（A-P1）          | REST `rest/itemcode-open.controller.ts`（验签入站）+ 表 `itemcode_claim_ledger` / `itemcode_inbox_events`                                      |
| 小程序旅程（A-P1）          | `apps/miniapp/src/pages/scan/`（入口品牌路由 + 验真领取）+ `api/itemcode.ts`                                                                   |
| 管理端                      | 一物一码 → 同步状态 / 核销流水 / 事件收件箱（`apps/admin/src/modules/itemcode/`），权限 `itemcode:read/update`                                 |

**A-P1 尚未落地**（M2 剩余）：每日对账与差异页（等 mono 的 `dict.claims` 落契约）、
待认领余额导入、品牌换装（N5）、真机联调（等 mono P3 + staging）。

## 5. 拍板记录

- 2026-11-30：凭据存法选**独立凭据表**（备选「brand_conf 加专用列」因字段名占用风险被否）。
- 2026-11-30：本期范围 P1（契约+客户端）+ P2（字典同步+后台）全做；mono 侧 P3 按开发总纲 §7.1
  「一个会话只管一个仓」交另一会话；verify/claim 旅程接线留在 A-P1。
- 2026-11-30：A-P1 扫码领取核心闭环落地（schema 流水表 + 领取/补发编排 + 撤销收件箱 +
  小程序旅程页 + admin 流水/收件箱页）；**N6 拍板：撤销扣回允许负余额**；`code` 语义钉死为
  码链接密文段；跨品牌路由本期只提示不跳转（目标 appid 映射随多品牌上线再补）。
