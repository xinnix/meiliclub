# 区域码 / 门店码层级改造方案（调研草稿，未实施）

> 日期：2026-12-22
> 状态：已按 owner 2026-12-22 拍板定稿并进入实施。
> owner 拍板：① 区域成员必须是已生成的门店码，选店范围只列已绑门店码的门店；② 省/市/区只是可选筛选条件（可只选「福建」不继续下钻），最终由人勾选具体门店码，多个门店码聚合为一个区域码。
> 背景：owner 反馈「区域码应该是门店码的上一级。可以自主建立区域码，然后选择所含的门店码，一般可以用类似于区域筛选的方法来选择。比如选择厦门区域码。扫码区域码应先到区域落地页再选/定位到具体门店」。

---

## 一、现状说明

### 1.1 数据模型（`infra/database/prisma/schema.prisma`）

| 模型                          | 关键字段                                                                                                   | 当前语义                                                                                                                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Store`（门店）               | `name/code/address/phone/status/sort`、`latitude/longitude`、`dealerId`、`externalId`、`liveCodeId`        | 线下门店。**没有省/市/区字段**；省市区只存在于上级 `Dealer` 上；`address` 对一物一码同步门店几乎为空。                                                                                                                                          |
| `Dealer`（`channel_dealers`） | `province/city/district`、`level`（总部/地区/门店）、`parentExternalId`                                    | 一物一码经销商字典。同步门店的 `dealerId` 全部指向 `level=地区` 的经销商，门店城市信息实际挂在这里。                                                                                                                                            |
| `LiveCode`（企微活码）        | `state/contactWayConfigId/qrUrl/status`                                                                    | 企微原生「联系我」活码，扫码直接加好友。                                                                                                                                                                                                        |
| `Store.liveCodeId`            | 外键 → `LiveCode`                                                                                          | 门店绑定的企微活码；**未绑定或活码停用的门店不参与区域码匹配**。批量生成活码见 `modules/livecode/services/store-livecode-batch.service.ts`（一店一码、员工随机接待、幂等预检、分桶绑定）。                                                      |
| `AreaCode`（区域码）          | `name`、`code`（`ac_` + 8 位 base36）、**`storeId String? @unique`**、`status`                             | 本地生成的物料二维码。**只有两种形态**：`storeId` 非空 = 固定门店码（一店最多一张，扫码直达本店，不依赖坐标）；`storeId` 为空 = 「全局近匹配码」（扫码按定位在**全量**候选门店里找最近一家）。**没有「区域」实体、没有区域 ↔ 门店多对多关系。** |
| `AreaCodeScan`                | `areaCodeId`、`matchedStoreId`、`latitude/longitude/distanceKm`、`source`（GEO/MANUAL/FIXED）、`userAgent` | 每次 `resolve` 落一条扫码日志，仅按 `areaCodeId` 统计扫码量。                                                                                                                                                                                   |

### 1.2 链路

- **二维码**：`AreaCodeService.getQr(code)` 用 `qrcode` 生成 dataURL，内容是 `${PUBLIC_SCAN_BASE_URL}/scan/a/<code>`，不落库、不缓存。
- **管理后台**：`apps/admin/src/modules/growth/area-code/`
  - `AreaCodeListPage.tsx`：列表展示 名称 / 区域码 / 绑定门店 / 扫码量 / 状态 / 创建时间；顶部「批量生成门店码」（调用 `batchCreateForStores`，为所有营业中 + 绑定启用中活码的门店生成一张固定门店码，已存在跳过）；行操作二维码/启停用。
  - `AreaCodeForm.tsx`：只有「名称」+「固定门店（单选下拉，可留空）」。留空即全局就近匹配。**没有多选、没有按城市/地区筛选**。
- **后端**：`apps/api/src/modules/areacode/`
  - `services/area-code.service.ts`：`createAreaCode/updateAreaCode/setStatus/removeAreaCode/getQr/batchCreateForStores/recordScan`；`resolveNearest`（固定码直达本店；否则 `listCandidates()` 全量取「营业中 + 未软删 + 有坐标 + 绑定启用中活码」的门店做 haversine 最近匹配或按 `storeId` 手动选店）；`listStores` 返回同一份**全量**候选。
  - `trpc/area-code.router.ts`：手写 tRPC CRUD + `getQr` + `batchCreateForStores`。
  - `rest/area-code-public.controller.ts`：`GET /api/areacodes/public/:code/{resolve,stores}`，`@Public` + 10 次/分钟/IP 限流；`resolve` 同时写 `AreaCodeScan`（`source` 取 `storeId → MANUAL` / 固定码 `FIXED` / 其余 `GEO`）。
- **扫码落地页**：`apps/api/public/scan/index.html`（由 `main.ts` 以 `/scan` 静态托管 + SPA 兜底，任何 `/scan/a/<code>` 都回该页，页面从 pathname 解析 code）。
  - `boot()`：拿 HTML5 定位（5s 超时）→ 调 `resolve` → 有 `store` 直接展示「门店卡 + 活码二维码」；`store` 为空时退到手动选店列表（`stores` 接口，全部候选按距离排序）。
  - 即：**区域码（storeId 为空）扫码不会停在区域落地页，而是直接跳到全国范围内最近的一家门店卡**；只有定位失败/无坐标才看到门店列表。
- **小程序**：`apps/miniapp/src/pages/store/bound.vue` 是「我的门店（领券绑店/换绑/到店券）」页面，**不消费区域码表也不解析 `/scan/a/<code>`**；仅有一处注释提到「对齐区域码匹配口径：仅 ACTIVE 可引导加好友」。区域码落地页目前是独立 H5，不依赖小程序页面；`/scan/a/<code>` 与 bound.vue 无调用关系。
- **权限/导航**：`areacode` 四动作权限（seed.ts），导航「内容与获客」→ `/area-codes`（`infra/shared/src/admin-nav.ts`）。

### 1.3 本地数据抽样（只读查询，供评估影响）

- 门店：`stores` 共 1138 家，全部 `ACTIVE`；`existed` 同步门店 1137 家（`dealer_id` 非空，上级 `Dealer.level` 全部为「地区」）；**仅 3 家绑定了活码，3 家可参与匹配**；有地址的只有 2 家。
- 城市信息：`channel_dealers` 59 家，其中 56 家有 `city`、58 家有 `province`；按门店统计，城市分布如 厦门 135、成都 100、重庆 71、杭州 71、南宁 66……（少数经销商缺 city，需人工补齐）。
- 区域码：`area_codes` 仅 1 条，为 `store_id IS NULL` 的全局码；固定门店码 0 条。

---

## 二、现状相对期望的问题点

1. **没有「区域」概念与区域→门店归属关系**：`AreaCode` 只能绑一家门店或完全不限范围。"厦门区域码" 无处表达；`storeId` 是单值外键且 `@unique`，一家门店也只能有一张固定码，无法表示一个区域码下含 N 家门店。
2. **区域码列表把两类东西混在一起**：`storeId` 非空是门店码，空是全局码，但列表/表单都叫「区域码」，没有类型列；新建表单把 `storeId` 叫「固定门店」、留空叫「全局就近匹配」，运营无法按心智能理解「区域 → 门店」层级。
3. **区域码扫码没有区域落地页**：非固定码扫码直接进入「附近最近门店卡」，候选是**全国所有绑定活码门店**，不受任何区域范围约束。没有「先到区域落地页，展示区域名 + 该区域门店列表/定位推荐，再由用户选店或确认推荐」的中间步骤。
4. **选门店缺少批量与地区筛选**：表单只有单选下拉（最多取 500 家做前端过滤），没有多选、按省/市/区筛选、名称搜索、分页；`Store` 表自身也没有省/市/区字段，城市只在 `Dealer` 上，且一物一码同步门店没有地址，难以做城市筛选和展示。
5. **数据就绪度陷阱**：区域码语义上以门店活码为最终承接，但当前 1138 家门店只有 3 家绑定了活码。即使做出区域码，区域落地页也会因「无可用门店」而空；运营容易误以为区域码坏了。需要在后台选店和落地页空态明确提示「已选 N 家、其中 M 家可展示（已绑定启用中活码）」。
6. **扫码日志维度不足**：`AreaCodeScan.source` 只有 GEO/MANUAL/FIXED，无法区分「区域码首次进入落地区」与「区域页内选店」；`matchedStoreId` 为空时区域码的推荐点击率难以统计。
7. **旧全局码兼容性**：可能已有印刷/试投的 `store_id IS NULL` 全局区域码（本地 1 条，生产待查）。改语义时必须保留其原有「全局就近匹配」行为，不能直接让旧码失效。

---

## 三、建议方案

### 3.1 领域定义（先对齐心智）

- **区域码**（AreaCode 上层）：运营自主命名（如「厦门」「厦门-思明区」），**包含 N 家门店**（N:M），是投放于城市/商圈物料的一级入口码。扫码 → 区域落地页。
- **门店码**（现有固定门店码）：一店一张，扫码直达该门店卡 + 活码二维码（门店立牌/易拉宝等门店物料场景），**不是区域码的必要条件**。
- **门店活码**：企微原生 `LiveCode`，仍是最终承接加好友的码；区域码/门店码只负责「把人带到正确的门店卡并展示该店活码」，不替代活码，也不改变活码 state 归因。
- 关系：`区域码 1 —— N 门店`（门店可属于多个区域码）；`门店 1 —— 0..1 门店码`（`AreaCode.storeId @unique` 保持不变）；`门店 1 —— 0..1 绑定活码`（`Store.liveCodeId` 保持不变）。

### 3.2 数据模型：复用 `AreaCode`，新增关联表（推荐）

不新建 RegionCode 主表，避免两套「码」的 code/二维码/启停用/扫码统计逻辑重复。继续复用 `area_codes`，新增多对多关联：

```prisma
// 区域码 ↔ 门店码（区域码成员；按 owner 拍板，成员必须是已生成的门店码）
model AreaCodeStore {
  id          String   @id @default(cuid())
  areaCodeId  String   @map("area_code_id")   // 区域码（storeId 为空）
  storeCodeId String   @map("store_code_id")  // 门店码（storeId 非空）
  createdAt   DateTime @default(now()) @map("created_at")

  areaCode  AreaCode @relation("AreaCodeMembers", fields: [areaCodeId], references: [id], onDelete: Cascade)
  storeCode AreaCode @relation("AreaCodeMemberOf", fields: [storeCodeId], references: [id], onDelete: Cascade)

  @@unique([areaCodeId, storeCodeId])
  @@index([storeCodeId])
  @@map("area_code_stores")
}
```

`AreaCode` 增加 `memberStoreCodes AreaCodeStore[] @relation("AreaCodeMembers")` 与 `memberOf AreaCodeStore[] @relation("AreaCodeMemberOf")`；删除门店码时关联成员级联清理，不会留下悬空成员。`Store` 侧的 `areaCodes` 关系仅改名为 `fixedAreaCode`（Prisma 关系名变更，无 SQL）。

- **成员约束（owner 拍板①）**：区域码只能勾选「已生成且启用中的门店码」对应的门店；未生成门店码的门店不出现在可选列表（不满足条件不展示）。后端 `create/update` 校验 `storeCodeIds` 全部是 `storeId != null && status=ACTIVE` 的门店码，否则抛业务错误。
- **多级地区筛选（owner 拍板②）**：省 / 市 / 区是三个可独立清空、可只选到任意一级的筛选条件（只选「福建」即列出福建全部可选门店码），不做行政区划强绑定；最终以人勾选的 `storeCodeIds` 为准，多个门店码聚合为一个区域码（同一门店码可属于多个区域码）。

**类型推导（不新增枚举列，兼容旧数据）**：

| 判定                                  | 类型                       | resolve 行为                                                              |
| ------------------------------------- | -------------------------- | ------------------------------------------------------------------------- |
| `storeId != null`                     | 门店码 `STORE`             | 直接返回该门店卡（现有 FIXED 逻辑，含无坐标直达、停业回退手动选店）       |
| `storeId == null` 且关联门店码数 > 0  | 区域码 `REGION`            | 区域落地页：只在该区域成员门店码对应的门店内匹配/排序，不直接透传全国候选 |
| `storeId == null` 且关联门店码数 == 0 | 历史全局码 `LEGACY_GLOBAL` | 保持旧行为：全量候选就近匹配；后台提示运营可补充门店码                    |

> 可选方案：新增 `kind` 枚举列需迁移回填旧行，收益只是显式性；当前推导规则简单且零数据迁移，故推荐不加列。若后续要支持「省级区域包含市级区域」的层级，再引入 `parentAreaCodeId` 或单独的 Region 表。

**门店区域字段（建议同批或紧接做）**：

- 在 `Store` 增加可空的 `province` / `city` / `district`（String?）：
  - 一物一码同步时从上级 `Dealer`（`level=地区`）回填，并在 `itemcode-dict-sync` 同步行 update 中刷新（仅当源有值，不覆盖人工补填？建议保留人工可改：同步只填空白或加 `regionSource`；最简：同步覆盖，人工门店由表单填写，可后续细化）。
  - 存量回填 SQL：`stores JOIN channel_dealers ON stores.dealer_id = channel_dealers.id` 写回 province/city/district（覆盖当前 1137 家中的 56 个有值经销商门店）。
  - 管理端 `StoreForm` 增加省/市/区（至少市级）可编辑，`StoreListPage` 增加城市列；手工门店由运营填。
- 若希望**零 `Store` 迁移优先上线**：Phase 1 的筛选可先通过 `store.dealer` 关系过滤/聚合省市区（1137/1138 家有 dealer，可行），手工门店无城市则归「未分区」。但仍建议 Phase 2 补上 Store 字段，否则手工店无法按城市筛、且依赖经销商数据质量。

### 3.3 接口改造

**shared（`infra/shared/src/index.ts`）**

- `CreateAreaCodeSchema`：新增可选 `storeCodeIds: z.array(z.string()).max(2000).optional()`；校验 `storeId` 与 `storeCodeIds` 互斥（由 service 校验；二者都有值时抛 `AREACODE_STORE_SCOPE_CONFLICT`）。`storeId` 校验不能与同店已有门店码冲突（现有 `@unique` 会抛 P2002，建议服务层转友好错误）。
- `UpdateAreaCodeSchema`：同样增加 `storeCodeIds`（`undefined` = 不改，`[]` = 清空成员；清空后退化为 LEGACY_GLOBAL，需在 UI 二次确认提示）。
- 可新增 `SetAreaCodeStoresSchema`（若独立 `setStores` mutation）。

**tRPC router（`area-code.router.ts`）**

- `getMany`：`include` 扩展 `_count.stores`、`store`（门店码绑定店）、可选 `stores.store` 名称摘要；返回增加推导字段 `kind: 'STORE' | 'REGION' | 'LEGACY_GLOBAL'`、`storeCount`；列表筛选支持 `kind`（按 `storeId` 是否为空 + 关联数区分，LEGACY 与 REGION 都要按 stores 计数，简单实现可用 `_count.stores: { gt: 0 }` / `{ equals: 0 }` 过滤，或先不加筛选只做展示列）。
- `getOne`：返回 `stores`（含 store 基本字段、liveCode 启用状态、是否已有固定门店码）。
- `create` / `update`：接收 `storeCodeIds`，校验其中每个 ID 都是 `storeId != null && status=ACTIVE` 的门店码（否则报错），事务内写 `AreaCode` + `AreaCodeStore` 全量替换（`deleteMany` + `createMany` skipDuplicates）；resolve 时再以门店 ACTIVE + 未软删 + 活码 ACTIVE 过滤可展示门店。
- 选店数据源：`listStoreCodeCandidates({ page, pageSize, search, province?, city?, district? })` 只返回已生成启用门店码的门店，支持省/市/区任意级单独筛选 + 关键字（门店名/门店码/码名）搜索与分页，同时返回 `regionOptions`（省市区可选值）。
- `batchCreateForStores`：保持不变；可增加可选 `storeIds` 参数支持「仅为某区域码下的门店生成门店码」（非必须，后续增强）。

**公开 REST（`area-code-public.controller.ts`）与服务**

- `resolveNearest(code, { latitude, longitude, storeId })` 返回增加：
  - `kind: 'STORE' | 'REGION' | 'LEGACY_GLOBAL'`
  - 区域码场景返回区域内可展示门店列表（营业中 + 未软删 + 绑定启用中活码）及 `recommendedStoreId`（有坐标时最近一家）；门店卡字段沿用现有 `AreaCodeStoreCandidate`。
  - 为减少 H5 两次请求，`resolve` 对 `REGION` 直接返回 `stores`（含距离排序）；`GET :code/stores` 对 `REGION` 也只返回区域内成员（非全量候选），`LEGACY_GLOBAL` 保持全量。
- 区域码 resolve 不再直接返回 `store`（或 `store` 置 null、由前端按区域页渲染）；固定门店码保持返回 `store`，前端原逻辑不变。
- 扫码日志：初始进入区域页码调用 `recordScan({ source: 'REGION', matchedStoreId: null })`（或记录推荐店 id 以统计推荐曝光）；用户在区域页选店调用 `resolve?storeId=...&source=MANUAL` 记 `MANUAL`。`source` 是 String 列无需迁移；如需区分推荐点击可后续加 `REGION_PICK`。
- 限流：`resolve` 10/min/IP 对区域页「进入 + 定位 + 选店」通常 2–3 次足够；若前端同时调用 `resolve` + `stores` 需注意合并请求或把限流调整为 20/min。
- 性能：区域成员门店预期几十到几百家，内存排序无压力；`AreaCodeStore` 查询 `include: { store: { include: { liveCode: true } } }` 一次取出即可。

### 3.4 Admin 新建/编辑区域码交互流程

**列表页（AreaCodeListPage）**

- 增加「类型」列：`区域码（N 家）/ 门店码 / 历史全局码`；「绑定门店」列：门店码显示门店名，区域码显示所含门店码数量（及名称摘要），全局码显示「未配置门店」。
- 顶部操作分组：`新建`（区域码主流程，多选已生成门店码的门店）；保留 `批量生成门店码`（Popconfirm 文案明确「先生成门店码，才能被区域码勾选」）。
- 二维码弹窗文案按类型区分：区域码提示「投放于城市/商圈物料；客户扫码进入区域页选择或定位门店」；门店码提示「投放于门店物料；扫码直达本店活码」。
- 可选：类型筛选 select（全部/区域码/门店码）。

**新建区域码表单（AreaCodeForm 改造）**

1. 码类型：`区域码`（默认）/ `门店码`；码类型切换时清空另一侧字段（互斥，后端兜底校验）。
2. 名称（必填，如「厦门」）。
3. 区域码 → 所含门店码（必选至少 1 个门店码）：
   - 用抽屉/弹窗「选择门店码」（自定义选择器组件）：
     - 筛选栏：省 / 市 / 区三级下拉（来自 `regionOptions`，每级均可单独选择和清空，例如只选「福建」；市级/区级选项按上一级联动过滤但非必选）、关键字搜索（门店名/门店码/码名）；
     - 表格服务端分页：勾选列、门店名、城市/区县、地址、活码（已绑定启用 / 未绑定）、门店码名称/编码；**只列已生成启用门店码的门店**（未生成门店码的不出现）；
     - 已选计数与已选门店码 Tag 预览，可跨页勾选/移除；
   - 保存时提交 `{ name, storeCodeIds }`，不含 `storeId`。
4. 门店码 → 固定门店单选（沿用现有逻辑，一店一张；留空仅用于兼容旧全局码）。
5. 编辑时回显关联门店码；历史全局码编辑时提示「选择门店码保存后即转为区域码」；区域码不允许同时有固定门店（后端兜底校验）。

**门店码入口**：保留现有固定门店单选 + 保留 `批量生成门店码` 按钮；运营需先生成门店码，才能在区域码里勾选该门店。

**StoreForm / StoreListPage**：增加省/市/区字段（可手输或 select 省市级联），列表展示城市；一物一码同步门店在详情显示上级经销商城市。

### 3.5 H5 扫码落地页流程（`apps/api/public/scan/index.html`）

```
扫码 /scan/a/<code>
  └─ 取 code，调 resolve（可先并行取定位，5s 超时）
       ├─ kind=STORE（门店码）→ 现有门店卡 + 活码二维码（不变）
       ├─ kind=LEGACY_GLOBAL → 现有逻辑（最近门店卡，无坐标退化门店列表）
       └─ kind=REGION（区域码）
            → 渲染「区域落地页」：
                · 标题：区域名（如「厦门」）+ 品牌头
                · 有坐标：顶部「为您推荐最近门店」卡（含距离、导航/选择按钮），下方按距离排序的门店列表
                · 无坐标/拒绝定位：直接展示区域门店列表（按 sort/名称）
                · 门店条目：店名、城市/地址（有则显示）、距离；点击 → resolve?storeId=xx&source=MANUAL → 门店卡 + 该店活码二维码
                · 空态：「该区域暂无可服务门店，请联系品牌客服」
  └─ 门店卡保留「不是这家店？手动选择门店」→ 回到该区域门店列表（而非全量）
```

- 区域页展示的门店必须与后端 `listStores`/`resolve` 一致：只列营业中且绑定启用中活码的门店；若产品要求展示全部区域门店但未绑活码的置灰，需另定义（推荐 v1 只列可服务门店，减少无效点击）。
- 不自动跳过区域页（遵循 owner「先到区域落地页再选/定位」）；仅固定门店码直达。可考虑区域只有 1 家门店时也仍展示区域页（用户点一下），或产品确认后优化为直达。
- 落地页仍是同域单文件 H5，URL 规则 `/scan/a/<code>` 不变，**已生成的二维码/物料无需重印**；代码码 `ac_` 保持不变。
- 小程序 `bound.vue` 无需改动（与区域码无耦合）；`StorePicker` 的选店列表如果以后要按区域筛选可另议，不属于本期。

### 3.6 迁移影响

- **新增迁移（纯增量、向后兼容）**：
  1. `CREATE TABLE area_code_stores` + 复合唯一 `(area_code_id, store_id)` + 索引 + 两个外键（`ON DELETE CASCADE`）；
  2. 可选同批：`ALTER TABLE stores ADD COLUMN province/city/district TEXT`（全文可空，无默认值）；
  3. 数据回填（独立 SQL/脚本，非 schema 变更）：`UPDATE stores SET province=d.province, city=d.city, district=d.district FROM channel_dealers d WHERE stores.dealer_id=d.id`（仅补空值或覆盖可按运营口径决定）。
- **不改动**：`area_codes` 现有列、`code` 值、`stores.live_code_id`、`live_codes`、二维码 URL。现存全局码仍按 LEGACY_GLOBAL 工作；如运营希望把它改成区域码，只需在后台给它勾选门店。
- **Prisma 关系名调整**：`Store.areaCodes` → 改名避免与 `areaCodeMemberships` 冲突，不影响 DB 列；注意按仓库流程使用共享库 `migrate diff` 生成 SQL + `migrate deploy`（共享库校验和漂移禁 reset）。
- **回滚**：Phase 1 仅新增表，回滚 drop 新表即可；Store 新列可空，回滚 drop column 不影响既有功能。
- **权限**：复用 `areacode:*` 与 `store:*`，不新增资源权限（若新增 store region 字段不需要新权限点）。

### 3.7 区域码与门店活码的关系（明确）

- 区域码成员是「门店码」（`AreaCode.storeId != null` 的记录），不是 `LiveCode`；门店码指向的门店是否可展示由 `Store.status=ACTIVE && deletedAt IS NULL && liveCodeId IS NOT NULL && liveCode.status=ACTIVE` 决定（沿用现有候选口径）。
- 选店抽屉显式展示「绑定活码」状态；成员必须是已生成且启用的门店码（owner 拍板①），resolve/listStores 再按门店营业 + 活码启用过滤可展示门店。
- 门店活码批量生成（`store-livecode-batch`）是区域码能对外投放的前置条件：当前仅 3/1138 家绑定，需运营按城市分批完成门店活码绑定后再发区域码物料；本方案不在代码层强制全部绑定，仅在 UI 与文档中提示。

---

## 四、分阶段实施与工作量估计

> 估算按 1 名熟悉本仓工程师人日（含自测）；不含等待运营数据（门店活码绑定、缺失城市补齐）。

| 阶段                          | 内容                                                                                                                                                                                                                                                                                                               | 交付/验证                                                                                         | 估算                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **P1 数据模型与后端（核心）** | 迁移 `area_code_stores` + `stores` 省市区列与回填；shared schema 加 `storeCodeIds`；service 支持区域成员（门店码校验）、`kind` 推导、resolve/listStores 区域范围限定、旧全局码兼容；router getMany/getOne/create/update、扫码 source、`listStoreCodeCandidates`；补充单测（区域限定/门店码直达/旧全局码/成员校验） | 单测通过 + tRPC 接口自测 + H5 resolve 返回形状验证                                                | 1.5 人日                                                      |
| **P2 Admin 区域码管理与选店** | 列表类型列/门店数/弹窗文案；区域码表单 + 门店码选择抽屉（省/市/区任意级筛选 + 搜索 + 服务端分页 + 多选）；`StoreForm` 省市区字段与列表城市列                                                                                                                                                                       | admin tsc + 浏览器新建「厦门」区域码并勾选多个门店码、回显/编辑/删除验证                          | 1.5–2 人日                                                    |
| **P3 H5 区域落地页**          | `public/scan/index.html` 增加区域页 UI（区域标题/最近推荐/区域门店列表/空态/返回区域），按 `kind` 分流，门店卡保留；限流与文案检查                                                                                                                                                                                 | 本地 H5 浏览器实测：区域码 → 区域页 → 选店 → 门店卡 + 活码图；固定码保持直达；无坐标/拒绝定位路径 | 1 人日                                                        |
| **P4 数据补齐与验收**         | Store 省市区回填（若 P2 未做则补上）；单测补全；API 真实 E2E/扫码冒烟；运营说明（需先批量绑门店活码）                                                                                                                                                                                                              | 类型检查/单测/lint；共享库迁移部署；落地页真机/浏览器验收                                         | 0.5–1 人日                                                    |
| **合计**                      |                                                                                                                                                                                                                                                                                                                    |                                                                                                   | **4.5–5.5 人日**（拆分可先交付 P1+P2 后台能力，再 P3 落地页） |

若想压到最小可用（不加 `Store` 省市区列、不接一物一码同步，仅用 Dealer 城市筛选 + 手工门店标为未分区）：约 3.5–4 人日，但手工门店无法按城市筛选，数据质量依赖 dealer，不推荐作为最终态。

---

## 五、风险与注意事项

1. **门店活码覆盖率极低（当前 3/1138）**：区域码落地页只展示可服务门店，若不先完成门店活码批量绑定，区域码投出去可能显示空态。上线前需要运营按城市跑 `store-livecode-batch` 预检/执行，并在 admin 区域码页展示可展示门店数。
2. **城市数据缺失**：3 个经销商缺 `city`；手工门店无 dealer/无地址。需在 Store 表单补省市区并回填，选店抽屉把无城市门店归到「未分区」可检索。
3. **旧全局码语义**：生产可能已有 `store_id IS NULL` 的码被投放。按推导规则保持 LEGACY_GLOBAL 行为，不做破坏性迁移；在后台提示可改造成区域码。
4. **共享库并行迁移**：按仓库约定用共享库 `migrate diff` 生成迁移 SQL + `migrate deploy`，禁止 `migrate reset`/`db push`；迁移前检查其他 worktree 是否占用共享库。新增表/可空列风险低。
5. **区域与门店码的概念**：门店码（固定门店码）仍是一店一张且 `storeId @unique`；区域码成员是门店码（按 owner 拍板①），因此运营必须先为门店生成门店码才能纳入区域码；`batchCreateForStores` 仍是批量前置入口。
6. **选门店性能与交互**：全量 1138 家不能继续用 `useList pageSize:500` 前端过滤；需要服务端分页/筛选接口和「全选筛选结果」语义（全选跨页需后端返回 id 列表，成本低但要设计清楚）。
7. **H5 细节坑**：全局 `TransformInterceptor` 响应包 `{success,data}`、`index.html` 禁缓存、`/scan/` 需 OpenResty 反代配置（既有运维注意项）；区域页新增请求后注意 10/min/IP 限流，必要时合并请求或调到 20/min。
8. **已定口径**：省/市/区只是筛选条件可任意级停止（owner 拍板②），最终人工勾选门店码；允许同一门店码属于多个区域码；区域码是否需要独立二维码前缀/短链（不需要，沿用 `ac_` + `/scan/a/<code>`）、是否要把区域页搬到小程序（当前落地页为独立 H5，小程序 `bound.vue` 无耦合）。
