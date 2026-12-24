# DEMO-SEED — 2026-12-16 甲方演示造数执行手册

> 目标：checklist §B 全部造数以幂等脚本落库（mono MySQL + meiliclub PG），同一脚本连跑两遍第二遍零新增。
> dev 演练已全部跑通（见 [DRILL-LOG.md](./DRILL-LOG.md)）；staging 通道就绪后按本手册执行。
> 红线：脚本只写「演示前缀」固定键的行，绝不 update/delete 他人数据；清数一律按 manifest 行 id；禁 truncate；禁 SSH。

## 一、脚本清单与执行顺序

| #   | 脚本                                               | 库           | 作用                                                                                                                | 幂等键                                                                  |
| --- | -------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | `pnpm tsx scripts/demo-seed/mono/seed.ts`          | mono MySQL   | 演示门店 + 店长/美容师登录链（角色查现有、用户/员工/expert 建）                                                     | `dealerCode` / `username` / `unionid` / `salerCode` / `(userId,roleId)` |
| 2   | `pnpm tsx scripts/demo-seed/seed-meiliclub.ts`     | meiliclub PG | 门店缓存对齐 + 员工映射 + 商品×2 + 服务项目 + 券模板×2 + 策略 + 演示顾客×2 + Contact + 员工积分预存 + HMAC 平台参数 | 固定 slug/id/externalId；HMAC 参数存在即跳过（绝不覆盖）                |
| 3   | `pnpm tsx scripts/demo-seed/seed-issue-history.ts` | meiliclub PG | 发卡历史 24 条（发放 10/领取 8/核销 6），ADMIN_BATCH 通道语义                                                       | 固定 id `demo-cpn-NNN` / `demo-cg-NNN` / `demo-ord-rd-NNN`              |
| 4   | `pnpm tsx scripts/demo-seed/seed-health.ts`        | meiliclub PG | 门店健康快照 3 天（GREEN→YELLOW→GREEN），复用 shared computeHealthScores                                            | `@@unique([storeExternalId, date])` upsert                              |
| 5   | `pnpm tsx scripts/demo-seed/verify.ts`             | 两库         | 静态断言 13 项（§B 逐项）                                                                                           | —                                                                       |
| 6   | `pnpm tsx scripts/demo-seed/verify.ts --e2e`       | 两库+API     | 核销链路：REST 领券 → REST 核销 → DB 终态断言                                                                       | 领券幂等（重复调用返回既有单）                                          |
| 7   | `pnpm tsx scripts/demo-seed/verify.ts --trigger`   | 两库+API     | 策略触发：直插事件 → 等 2 分钟补扫 → MarketingRun SUGGESTED                                                         | 事件 `dedupeKey` + run 唯一键，已有 run 直接跳过                        |
| 8   | `pnpm tsx scripts/demo-seed/reset-demo.ts`         | meiliclub PG | **演示前 1 小时**复位：裂变归因/券弹窗态/积分弹窗/余额核对/今日清点                                                 | 行 id 白名单 + 演示账号白名单；按日凭证 `DEMO-TOPUP-<date>`             |

`--with-mock-employees`：seed-meiliclub.ts 的旗标，**dev 演练用**（造 mock Employee + StoreStaff 配对）。staging 真实企微通讯录同步后**勿带**，见 §五。

## 二、前置条件

- 仓库根 `.env` 有 `DATABASE_URL`（meiliclub PG）；mono 侧默认读主检出 `/Users/xinnix/code/luolifen-mono/server/.env`（本地 dev）。staging 见 §三。
- `@meiliclub/shared` 已构建（`cd infra/shared && ./node_modules/.bin/tsc`）——seed-health/verify 复用打分与词表。
- verify `--e2e`/`--trigger` 需 API 在跑（默认 `http://127.0.0.1:3030/api`，`DEMO_API_BASE` 可覆盖）；`--trigger` 需等事件补扫 Cron（每 2 分钟）跑完一轮。
- 从**仓库根目录**执行（脚本用 cwd 推导路径并校验）。

## 三、staging 执行环境变量

staging 通道就绪后，在执行机 export（连接串从 orchestrator/owner 处获取，本批禁 SSH）：

```bash
export DEMO_DATABASE_URL='postgresql://...'        # staging meiliclub PG（整串，覆盖 .env）
export DEMO_MONO_MYSQL_URL='mysql://user:pass@host:3306/dbname'  # staging mono MySQL（整串）
export DEMO_API_BASE='https://<staging-api>/api'   # verify --e2e 用（缺省 127.0.0.1:3030）
# export DEMO_STAFF_PASSWORD='...'                 # 可选：覆盖演示口令（缺省见 common.ts DEMO 常量）
```

注意：

- `DEMO_MONO_MYSQL_URL` 指向的库必须是 staging mono 业务库（dev 默认 `yima-dev`；**员工链数据在 lily-dev 口径**——staging 连接串以 orchestrator 给的为准，勿想当然）。
- 脚本对库名含 `prod` 有防呆告警，仅提示不阻断——连接串打错靠人确认。

## 四、checklist §B 逐项对照

| §B 项              | 造数脚本                   | 验收（verify 断言 / SQL）                                                                                                                                                   |
| ------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §B1 演示门店       | mono/seed + seed-meiliclub | `§B1` ×2 断言：mono `isStore=1` 且 PG Store ACTIVE；SQL：`SELECT id,name FROM dealer_dealer WHERE dealerCode='DEMO-STORE-001'`                                              |
| §B2 员工账号×2     | mono/seed                  | `§B2` ×2 断言：小芳登录链全通 + 店长 `store_manager` 角色且 dealerId=门店 id                                                                                                |
| §B3 员工积分预存   | seed-meiliclub             | `§B3`：balance ≥ 最小 ACTIVE 礼品价。**事实源在 meiliclub** `staff_points_accounts`（IMPORT 流水 credentialId 幂等）；mono `user_account.salePoints` 是旧中台口径，**不动** |
| §B4 券模板×2       | seed-meiliclub             | `§B4` ×2：REDEEM 满赠券 + 到店券（LIST scope 存 **Store.id** cuid，非 externalId）ACTIVE                                                                                    |
| §B5 演示商品×2     | seed-meiliclub             | `§B5` ×2：商品 ACTIVE 可加购；到店券 serviceItemId ↔ SkinServiceItem 映射（报告页预选）                                                                                     |
| §B6 SkinTip 池验证 | （核查任务，无造数）       | `§B6`：ACTIVE ≥22 且 `findSkinTipMedicalViolations` 零命中（dev 实测 22 条 0 违禁）                                                                                         |
| §B7 营销策略       | seed-meiliclub             | `§B7`：策略 ENABLED（`behavior.skin_test_completed`→CONTACT→SUGGEST_COUPON）+ 模板 ACTIVE；`--trigger` 断言 MarketingRun SUGGESTED                                          |
| §B8 发卡历史       | seed-issue-history         | `§B8`：≥20 且 漏斗 发放>领取>核销>0（24/14/6）                                                                                                                              |
| §B9 健康快照       | seed-health                | `§B9`：≥2 天且色标合法（dev 实测 3 天 100/66.7/100）                                                                                                                        |
| §B10 核销链路      | verify --e2e               | 领券建 0 元到店单 → 员工核销 COMPLETED/REDEEMED → 应结凭证 39800 分 PENDING                                                                                                 |
| reset（演示前）    | reset-demo                 | 摘要逐项 [RESET]/[OK]；人工项清单脚本结尾输出                                                                                                                               |

## 五、staging 侧 owner 动作（脚本不做）

1. **员工映射 phone 配对**：staging 先跑真实企微通讯录同步（Employee 以 `wecomUserid` 落库），再跑 seed-meiliclub.ts（**勿带 `--with-mock-employees`**）——StoreStaff.phone ↔ Employee.phone 唯一命中自动配对，早报扇出依赖 staff_accounts.phone ↔ employees.phone。演示账号手机号（13900001001/13900001002）需在企微通讯录中真实存在并由 owner 绑定。
2. **员工真实登录**：演示用 `demo_xiaofang` / `demo_dianzhang`（口令见 common.ts；`DEMO_STAFF_PASSWORD` 可覆盖），staffapp 账号密码登录自动建/绑 staff_staff。
3. **KF 48h 窗口**：演示前王女士号给顾问发一条企微消息预热（sidebar 建议依赖 48h 窗口）。
4. **当日健康快照**：每日 04:00 任务自然跑；当日快照未生成时 admin `/insight` 补跑。seed-health 只保底历史 3 天。
5. **早报**：演示用前一天 20:00 实推的企微消息（当天演示时间等不到推送）。

## 六、复位与清数

- **演示前 1 小时**跑 `reset-demo.ts`（可先 `--dry-run` 预览）。脚本复位：裂变归因（referee=演示账号白名单，逐行 id 输出后删）、券弹窗服务端态（POPPED/NOTIFIED/SKIPPED→PENDING，CLAIMED 不动）、积分弹窗（DISPLAYED→PENDING）、积分余额核对（连续性校验 + 不足按日补 IMPORT）、发卡今日清点（只读）。
- **必须人工**（脚本结尾输出）：小程序本地 storage 按天频控（换号/清缓存/跨天）、闺蜜号干净新客、KF 48h 预热、当日快照确认、早报口径。
- **彻底清数**（演示后，如 owner 要求）：按 manifest（`scripts/demo-seed/.state/manifest-*.json`，已 gitignore）逐 id 删除；mono 侧按 `storeIds/adminUserIds/staffIds/expertIds` 删。全剧本目录脚本 INSERT-only，不碰他人行。

## 七、已知口径（任务 10 核实结论）

- **员工积分唯一事实源**在 meiliclub `staff_points_accounts`（D5-B 拆分后）；mono `user_account.salePoints` 不参与兑换，复位不触碰。
- **兑换商品侧**在 meiliclub Gift/积分商城（D5-B），mono 无需造兑换商品。
- **storeScopeIds 存 meiliclub Store.id（cuid）**：跨仓对齐经 `Store.externalId` ↔ mono `dealer_dealer.id`；改 scope 手工配数据时勿填 externalId。
- 到店券核销应结 = `storeSettlementFen`（39800 分），核销产生 `StoreSettlementRecord(status=PENDING)`，orderId 唯一幂等。
- 策略触发断言依赖事件补扫 Cron（每 2 分钟回放 events 表）；CONTACT 桥按 `Contact.userId` 反查，故演示顾客须有 Contact 行（seed-meiliclub 已造）。

---

## 八、结算/分账演示增量（v2，12-25 演示用）

> 适用：**2026-12-25（周五）现场演示**「第三幕 · 后台钱怎么分」（30% 口径：DEALER 20% + STORE 10% / 品牌余 70%）。
> 蓝图：`plans/2026-12-19-12-25-演示方案与落地排期.md` §3.2 / §4.2。
> 本增量只动 `scripts/demo-seed/`，沿用 v1 红线：固定 id/前缀幂等、只增不删他人行、禁 truncate、禁 SSH；连接串走 `DEMO_DATABASE_URL` / `DEMO_MONO_MYSQL_URL`。

### 8.1 脚本清单

| #   | 脚本                                              | 作用                                                                                                                                      | 幂等键                                                                                                     |
| --- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | `pnpm tsx scripts/demo-seed/seed-settlement.ts`   | 写 `PROFIT_SHARING_CAP_BPS=3000`、分账规则×1（DEFAULT 多级比例）、演示商品「分账演示商品」¥100、预造已完成订单×3；可选自动调 tRPC「补记」 | 固定 id：`demo-ps-rule-default` / `demo-ps-product-100` / `demo-ps-order-{100,298,398}`（单号 `demoqs-*`） |
| 2   | `pnpm tsx scripts/demo-seed/verify-settlement.ts` | 静态断言（上限 / 规则 / 商品 / 订单与归属快照）+ 流水断言（真实引擎 floor 口径金额、payeeType=BRAND、无 CAP_EXCEEDED）                    | —                                                                                                          |
| 3   | `pnpm tsx scripts/demo-seed/reset-settlement.ts`  | 彩排/演示前清理出演练残留：**默认 dry-run 预览**，`--apply` 才删预造订单+流水；**保留**上限、规则、演示商品                               | 固定 id / 固定单号 + `manifest-settlement.json` 白名单                                                     |

说明：分账流水**不直接手写**——脚本只插订单，流水统一走真实引擎（后台「补记」`settlement.backfillCompletedOrders` 或订单完成旁路记账）。清理用独立 `reset-settlement.ts`（与 v1 `reset-demo.ts` 分工：前者清分账预造订单/流水，后者复位裂变/弹窗/积分等；两者可分别执行，互不覆盖）。

### 8.2 执行顺序（测试库 / staging，仓库根执行）

```bash
# 0) 连接串 / API（staging 必 export；本地 dev 可只 export DEMO_DATABASE_URL 指向演练库）
export DEMO_DATABASE_URL='postgresql://...'                 # meiliclub PG（staging 或专用演练库）
export DEMO_MONO_MYSQL_URL='mysql://user:pass@host:3306/dbname'
export DEMO_API_BASE='https://<staging-api>/api'            # 补记自动调用用；缺省 http://127.0.0.1:3030/api
export DEMO_ADMIN_USERNAME='superadmin@example.com'         # 可选，缺省 superadmin@example.com
export DEMO_ADMIN_PASSWORD='<管理员口令>'                    # 与 DEMO_API_BASE 同时提供才会自动补记
# export DEMO_TRPC_URL='https://<staging-api>/trpc'         # 可选；缺省由 DEMO_API_BASE 去掉 /api 后拼 /trpc

# 1) v1 基线（首次/换库）：mono/seed.ts → seed-meiliclub.ts → seed-issue-history.ts → seed-health.ts
#    —— 提供 manifest-mono.json 的 storeExternalId / expertExternalId 与 PG 演示门店缓存
pnpm tsx scripts/demo-seed/mono/seed.ts
pnpm tsx scripts/demo-seed/seed-meiliclub.ts            # staging 勿带 --with-mock-employees
pnpm tsx scripts/demo-seed/seed-issue-history.ts
pnpm tsx scripts/demo-seed/seed-health.ts

# 2) 分账增量造数（幂等；连跑两遍第二遍「新增 0 / 跳过 7」）
pnpm tsx scripts/demo-seed/seed-settlement.ts

# 3) 补记（二选一）：
#    a. 上一步已提供 DEMO_API_BASE + DEMO_ADMIN_PASSWORD → 脚本自动调 tRPC 补记并打印「扫描/新记/跳过/失败/超上限」
#    b. 否则手动：admin → 商城 → 资金 → 记账流水页 → 点「补记」
#       （等价调用：POST <trpc>/settlement.backfillCompletedOrders，Bearer 管理员 accessToken）

# 4) 验收
pnpm tsx scripts/demo-seed/verify-settlement.ts

# 5) 彩排/演示前复位（默认 dry-run 预览，确认后加 --apply）
pnpm tsx scripts/demo-seed/reset-settlement.ts
pnpm tsx scripts/demo-seed/reset-settlement.ts --apply
#    清理后重跑第 2 步 + 补记，即回到演示初态
```

### 8.3 口径与安全开关（写死，不改）

- `PROFIT_SHARING_CAP_BPS` = `'3000'`（SystemSetting 存**字符串**，`group='profit_sharing'`）。
- 分账规则 1 条（`scope=DEFAULT`、`enabled=true`，一条规则覆盖各级比例）：`dealer 2000 bps` + `store 1000 bps` + `beautician 0` + `brand 0`，非余款方合计 3000 ≤ cap 3000；品牌收款模式（`payeeType=BRAND`）品牌得余 70%。
- 演示商品：「分账演示商品」¥100（`priceFen=10000`），`ACTIVE`、`stock=99`、`marketingOnly=false`（商城列表可见）、`slug=demo-settlement-product`。
- 预造订单 3 笔（`source=MINIAPP`、`status=COMPLETED`、`confirmedAt` 非空、有 `OrderItem`）：¥100 / ¥298 / ¥398；归属快照 `attributionStoreId`（演示门店 `Store.id`）、`storeExternalId`（manifest-mono 门店 id）、`dealerExternalId`（演示经销商 externalId）、`beauticianExternalId`（manifest-mono 美容师 id）、`paySubMchid=null`。
- **只读校验、绝不写**：`WX_PAY_COLLECT_MODE` 必须保持 `BRAND`、`PROFIT_SHARING_ENABLED` 必须保持 `false`（脚本发现被改成 `STORE`/`true` 直接报错，不代为修改）。

### 8.4 验收断言（`verify-settlement.ts`）

退出码：`0` 全过；`1` 有断言失败；`2` 静态全过但尚无流水（提示先补记）。

| 分组    | 断言                                            | 期望                                                                                                                                                           |
| ------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §分账-1 | `PROFIT_SHARING_CAP_BPS` + 红线开关             | DB value=`3000`；`ENABLED` 非 true、`COLLECT_MODE`=BRAND                                                                                                       |
| §分账-2 | 规则×1 启用 + 合计                              | `DEFAULT/dealer 2000/store 1000/beautician 0/brand 0`；启用 DEFAULT 规则数=1、非余款方合计 3000 ≤ cap                                                          |
| §分账-3 | 演示商品                                        | `demo-ps-product-100` ACTIVE / ¥100 / stock>0 / marketingOnly=false                                                                                            |
| §分账-4 | 预造订单×3（MINIAPP/COMPLETED/items）+ 归属快照 | `demo-ps-order-{100,298,398}`，归属关联 Store/Dealer/StoreStaff 齐全，与 manifest-mono 对齐                                                                    |
| §分账-5 | 流水金额（按库内规则率 floor 实算并双向核对）   | ¥100 → dealer **2000** / store **1000** / brand **7000**；¥298 → **5960 / 2980 / 20860**；¥398 → **7960 / 3980 / 27860**；`payeeType=BRAND`、无 `CAP_EXCEEDED` |

### 8.5 人工项（脚本不做/现场注意）

1. **补记入口**：admin → 商城 → 资金 → 记账流水页点「补记」；或提供 `DEMO_API_BASE` + `DEMO_ADMIN_PASSWORD` 重跑 `seed-settlement.ts`。注意 tRPC 挂在 `/trpc`（不在 `/api/trpc`），脚本会自动由 `DEMO_API_BASE` 推导。
2. **分账规则页**：打开确认顶栏显示「当前分账上限 30%」，列表 2 条（经销商 20% / 门店 10%）启用；**现场不新建、只展示/改已配好的**。
3. **引擎状态卡**：分账执行/回退/账单三页可打开即可，状态卡应显示真实分账开关未开（待资质）；**现场不点「执行分账」**。
4. **对账单**：现场在「对账单」生成当期 → 登记线下结算 → 导出 CSV 验收；彩排后可跑 `reset-settlement.ts` 重置预造订单/流水，再重跑 seed + 补记恢复。
5. **演示商品价格**：默认 ¥100 便于现场讲 20/10/70；如 owner 决定改价，需同步改 `common.ts` 的 `DEMO.settlement.product.priceFen` 与预造订单口径（连跑 verify 会校验）。
6. **v1 复位仍按 §六**：`reset-demo.ts` 与人工项（券弹窗频控、KF 48h 预热、健康快照）照旧执行。

### 8.6 口径坑（实测记录）

- **SystemSetting 是 string KV**：`PROFIT_SHARING_CAP_BPS` 写 `'3000'`（不是数字），`group='profit_sharing'`；`SettingsService` 按 DB → env 读取，直接写库后需等实例热重载或重启（admin 平台参数页保存会触发 reload）。
- **规则 partial unique index**：`scope='DEFAULT'` 全表唯一（不再按 beneficiary）。若固定 id 不存在但已有非演示 DEFAULT 规则占位，脚本会明确报错（绝不改他人行）——先在后台停用/删除或人工确认。
- **流水只能由引擎生成**：`ProfitSharingLedger.orderId` 唯一，补记幂等（已存在跳过）；`CAP_EXCEEDED` 时引擎不落流水直接返回失败，verify 会因缺流水/断言失败暴露。
- **删除顺序**：`OrderItem.orderId → Order.id` 外键默认 Restrict，reset 必须先删明细再删订单；`ProfitSharingLedger` 无外键按 `orderId`/固定单号白名单删。
- **`paySubMchid` 留空**：预造单按现网 BRAND 收款口径留 `null`，引擎解析收款方回落 `BRAND`；`WX_PAY_COLLECT_MODE` 保持 `BRAND` 时流水 `payeeType=BRAND`。
