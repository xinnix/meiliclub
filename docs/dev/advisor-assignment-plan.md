# 专属顾问分配 + 加粉组件升级方案（advisor-assignment-plan）

> 状态：**Phase 0 / A / B 已落地（Phase 0 于 2026-10-27 `b19419c`；Phase A+B 于 2026-10-27 实现并 API 层 E2E 验证），Phase C 与真机 V1-V7 未做**。实现记录见 `docs/ROADMAP.md`「专属顾问分配 + 「联系我」插件已落地」条目。
> 原始立项（2026-10-26，用户发起「添加顾问这块应该升级为联系我组件」+「顾问应该有分配逻辑，不应该一次展示所有顾问」；三轮拍板：交付=只出设计文档 / 策略=负载最少优先 / 粘性=长期粘性 + 用户限次换人 / 转人工=按目标分流入知会模式（§3.6），知会模式先行落地）
> 关联：`docs/product/prd.md` F2（引导加企微）、F8（活码获客）、D6（联系我 vs 获客助手）、D10（引入双路径）；`docs/product/backlog.md`（挂账条目，本方案取代该条目原始描述）；`docs/ops/wecom-e2e-checklist.md` B.1/B.2；`docs/dev/kf-reception-flow.md` §4（现有选人流水线）、§11（二维码 95018 已知缺陷，本方案 §3.6 根治其知会路径）；`docs/dev/system-spec.md` §2.2
> 立项规则提醒（`docs/README.md` 配合规则）：排期时功能规格进 PRD 为 **F12**（分配）/ **F12.1**（联系我插件），本文降级为实现参考。当前按 KOC 方案先例挂 backlog，不进 PRD。

---

## 1. 现状盘点（2026-10-26 代码基线）

### 1.1 展示链路：无身份、无分配、全量

| 环节   | 位置                                                      | 现状                                                                                                                      |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API    | `GET /employees` → `employee.service.ts:listForMiniapp`   | 无 JWT、无任何入参，`where: { isActive: true }` orderBy `sort asc, createdAt desc`，**全量返回** + 每个顾问 lazy 生成活码 |
| 顾问页 | `apps/miniapp/src/pages/staff/index.vue`                  | `v-for` 平铺全部顾问 → `uni.previewImage` 长按识别                                                                        |
| 核销页 | `apps/miniapp/src/pages/order/external/redeem.vue:92-106` | `staffApi.list()` 后 `.find(e => e.qrUrl)` 取**首位**，展示「添加专属顾问」卡                                             |
| 活码   | `wecom/services/contact-way.service.ts:resolveForMember`  | `add_contact_way(type=1, scene=2)`，state=`emp_${userid.slice(0,20)}`，落 `LiveCode`                                      |

**结论**：`sort` 全为 0 时，核销页**永远推同一个人**（E2E B.2 实测即此现象）；顾问页则把全部顾问摊开给客户挑。两者都不是"分配"，是"列表取首"。

### 1.2 归属链路：加好友之后才有主

`Contact.ownerEmployeeId` 的唯一自动写入点是 `external-contact.service.ts:handleAdd` —— 企微 `add_external_contact` 回调携带 `UserID`（添加方成员 userid）→ 反查 `Employee` → **仅空写**首属（防踩 admin 改派）。加好友**之前**系统里没有任何"这个客户归谁"的记录，因此：

- 无法做"我的专属顾问"（无主可依）；
- 无法做负载均衡（没有分母）；
- 无法做换人（没有可换的记录）。

### 1.3 加粉组件：backlog 已挂账，遗漏三个实现细节

backlog「加粉组件升级」条目的判断（`scene=1` config_id、插件 ID `wx104a1a20c3f81ec2`、state 归因未知）经官方文档核实**准确**。对照 `path/93582`（「联系我」插件）与 `path/92228`（add_contact_way）补充三点：

1. **`scene=1` 不返回 `qr_code`**（文档明示「qr_code 仅在 scene 为 2 时返回」）→ `LiveCode.qrUrl` 是非空必填字段，**必须放开可空**，否则 scene=1 落库必炸；
2. **state 前缀必须分叉**：`resolveForMember` 按 `state startsWith statePrefix` + `memberUserids contains` 查活码，scene=1 与 scene=2 混用 `emp_` 会把二维码型活码查出来（拿到没有 plugin 意义的 config*id）→ scene=1 独立前缀 `ap*`；
3. **插件仅支持微信小程序环境**（文档「插件运行环境说明」：企业微信环境暂不支持）→ 必须保留二维码兜底，且 H5/企微宿主一律走兜底。

插件关键契约（已核实，实现时照抄）：

```
app.json:  "plugins": { "contactPlugin": { "version": "1.4.3", "provider": "wx104a1a20c3f81ec2" } }
页面 json:  "usingComponents": { "cell": "plugin://contactPlugin/cell" }
WXML:      <cell bind:startmessage="..." bind:completemessage="..." plugid="{config_id}" />
completemessage: { errcode, name, headurl, notifytype }  // notifytype 0=消息通知 1=二维码
错误码: -3002 配置信息失败 / -3004 授权失败 / -3005 消息发送失败 / -3006 已是好友(仍展示二维码) / -3008 无客服人员
```

前置：小程序管理后台 → 设置 → 第三方服务 → 插件管理 → 添加 `wx104a1a20c3f81ec2`（**免审核**，但需人工点一次）。

### 1.4 转人工链路：全量转接待，AI 升级即退场

`escalateAndReply`（`kf-reply-actions.service.ts`）把三类升级触发（前置意图路由 `kind=escalate` / 生成层 `turn.escalateToHuman` / 合规拦截 `turn.complianceBlocked`）一律收敛到同一链路：trans 转接待（service_state 2→3 指定人 / 2 待接入池）→ 会话与联系人置 ESCALATED → **AI 停止服务**。实测代价：

- 转接话术必须凭 trans 响应的 `msg_code` 走 `send_msg_on_event`（20 秒有效；state 2/3 下普通 send_msg 被 95018 拒）；
- 二维码引导在转接后**必然静默失败**（图片无事件响应通道，`kf-reception-flow.md` §11 known issue）；
- 专属顾问是销售，本不应接管客服会话——接手客户的正确方式是企微好友私聊，而非接管 KF 会话。

→ 由此催生 §3.6 知会模式：升级目标是有归属的专属顾问时，不转接待、AI 继续服务、只派单知会顾问。

---

## 2. 产品定义

### 2.1 一句话

小程序端的「销售顾问」从**公共列表**变为**专属分配**：每位客户在首次进入顾问场景时被分配一位顾问并长期保持，通过企微「联系我」小程序插件一键添加；后端按负载均衡分配、支持限次换人、顾问不可用时自动重分配。

### 2.2 分配策略（拍板：负载最少优先）

```
候选池 = Employee where isActive = true
                     and acceptingNew = true
                     and wecomUserid != ''
                     and (pluginConfigId != null or qrUrl != null)   -- 有可用投递能力
score(e) = 1.0 * activeAssignments(e) + 0.5 * newFriends30d(e)
选 score 最小者；同分 → sort asc → createdAt asc → 轮询（Redis 计数器回绕）
```

- `activeAssignments` = `AdvisorAssignment` where `employeeId=e AND status='ACTIVE'`（**分配即承接责任**，含尚未加好友的）
- `newFriends30d` = `Contact` where `ownerEmployeeId=e AND createdAt > now-30d AND (utmSource LIKE 'ap_%' OR utmSource LIKE 'emp_%')`（仅统计顾问渠道带来的好友——KF 引导 `kf_` 等其他渠道不计入，防渠道流量歪斜负载权重；口径与 §3.4「分配→加好友转化」指标一致，纠偏"分得到但加不上"的顾问）
- 权重 1.0 / 0.5 落配置（`ADVISOR_LOAD_W1` / `ADVISOR_LOAD_W2`），默认值即上式
- **承接上限** `Employee.maxActiveCustomers`（可空=不限）：`activeAssignments >= max` → 移出候选池
- **池耗尽**（全部达上限或全无投递能力）按 `ADVISOR_OVERFLOW_POLICY`：
  - `ALLOW`（默认）：仍取 score 最小者 —— 不阻断转化
  - `BLOCK`：返回 `ADVISOR_POOL_EXHAUSTED`，前端兜底到公域客服入口（`/customer-service/entry`）

**可解释性**：分配时把 `{ score, activeAssignments, newFriends30d, reason }` 快照进 `AdvisorAssignment.scoreSnapshot`（vision §9「可解释」要求：能回答"为什么是他"）。

### 2.3 粘性与换人（拍板：长期粘性 + 用户限次换人）

| 场景                 | 行为                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 已有 ACTIVE 分配     | 直接返回，不再重算（**粘性优先，负载只在无主时生效**）                                                                         |
| 用户点「换一位顾问」 | 排除当前顾问 + 该用户近 30 天被换下的顾问 → 重新分配；旧记录 `status=REPLACED`                                                 |
| 换人配额             | `ADVISOR_ROTATE_LIMIT=3` 次 / `ADVISOR_ROTATE_WINDOW_DAYS=30` 天；超限抛业务异常 `ADVISOR_ROTATE_LIMIT`（前端置灰按钮 + 文案） |
| 顾问停用/离职        | lazy 校验命中 → 旧记录 `status=REVOKED, reason=ADVISOR_INACTIVE` → 自动重分配 + 事件打点；admin 停用员工时同步主动触发         |
| 顾问满员             | 只影响**新**分配（`acceptingNew`），已分配客户不动                                                                             |
| 匿名 → 登录          | 查询时 lazy 升级（见 §3.3），不额外做归并 Cron                                                                                 |

**不做**：客户自助浏览全部顾问选人。挑单会击穿均衡，也会让"专属"失效。

### 2.4 投递形态（联系我插件 + 二维码兜底）

```
delivery = PLUGIN  当 ADVISOR_PLUGIN_ENABLED=true 且 scene=1 configId 就绪 且 宿主=微信小程序
         = QR      其余情况（含 H5、企微环境、插件调用失败）
```

前端统一渲染组件：PLUGIN 走 `<cell plugid>`（点击拉起加好友半屏），QR 走现有 `uni.previewImage`（长按识别）。**插件是增强不是唯一入口**（backlog 已明确的原则，本方案继承）。

---

## 3. 设计

### 3.1 数据模型（一次迁移）

```prisma
// 顾问分配单 —— 客户与顾问关系的唯一事实源（加好友前的"主"由它承载）
model AdvisorAssignment {
  id          String                 @id @default(cuid())
  subjectType AdvisorSubjectType     // USER | ANON
  subjectId   String                 @map("subject_id")
  employeeId  String                 @map("employee_id")
  status      AdvisorAssignmentStatus @default(ACTIVE) // ACTIVE | REPLACED | REVOKED
  source      AdvisorAssignSource    // STAFF_PAGE | REDEEM | MALL | KF_UPGRADE | USER_ROTATE | ADMIN
  reason      String?                // OWNER | LEAST_LOAD | OVERFLOW | STICKY | REASSIGN
  scoreSnapshot Json?                // { score, activeAssignments, newFriends30d, candidates }
  assignedAt  DateTime               @default(now()) @map("assigned_at")
  endedAt     DateTime?              @map("ended_at")
  endedReason String?                @map("ended_reason") // USER_ROTATE | ADVISOR_INACTIVE | ADMIN
  replacedById String?               @map("replaced_by_id") // 换人后指向新记录
  createdAt   DateTime               @default(now()) @map("created_at")
  updatedAt   DateTime               @updatedAt @map("updated_at")

  employee Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)

  @@index([employeeId, status])
  @@index([subjectType, subjectId, status])
  @@map("advisor_assignments")
}
```

**唯一性用 partial unique index**（Prisma schema 表达不了，迁移里手写）：

```sql
CREATE UNIQUE INDEX advisor_assignments_active_subject_uq
  ON advisor_assignments (subject_type, subject_id) WHERE status = 'ACTIVE';
```

并发安全：写入用 `ON CONFLICT DO NOTHING` 语义（Prisma `create` 捕 P2002 → 重查返回），保证单实例/多实例都不会给同一客户分两个人。

```prisma
model Employee {
  // ...既有字段不变
  pluginConfigId     String?  @map("plugin_config_id")     // scene=1「在小程序中联系」型 config_id（插件 plugid）
  maxActiveCustomers Int?     @map("max_active_customers") // 承接上限，null=不限
  acceptingNew       Boolean  @default(true) @map("accepting_new") // 暂停接新客（不影响存量）
  assignments        AdvisorAssignment[]
}

model LiveCode {
  qrUrl  String?  // ← 由非空放开可空（scene=1 不返回 qr_code）
  scene  Int      @default(2) // ← 新增 1=在小程序中联系 2=二维码
}
```

枚举：`AdvisorSubjectType { USER ANON }`（CONTACT 主体暂无创建方——加好友后的归属走 `Contact.ownerEmployeeId`（§1.2），不经分配表，待出现真实场景再加）、`AdvisorAssignmentStatus { ACTIVE REPLACED REVOKED }`、`AdvisorAssignSource { STAFF_PAGE REDEEM MALL KF_UPGRADE USER_ROTATE ADMIN }`。

### 3.2 分配服务

新 `apps/api/src/modules/employee/services/advisor-assign.service.ts`：

```
resolve(ctx, source) →
  1. 主体解析：user JWT → USER:userId；否则 x-anon-id → ANON:anonId；都无 → 临时（不落库，sticky=false）
  2. 查 ACTIVE 分配
     ├─ 命中且顾问可用        → reason=STICKY 直接返回
     ├─ 命中但顾问不可用      → REVOKE + 重分配（reason=REASSIGN）
     └─ 无                    → 分配
  3. 分配：候选池 → score 最小 → partial unique 冲突重查 → 落库 + emit 事件
  4. 投递：ensureDelivery(employee) → { mode, configId?, qrUrl? }
```

`rotate(ctx)`：校验配额 → 排除当前/近期被换下 → 复用 `分配的 3.` → 旧记录 `REPLACED` + 新记录 `source=USER_ROTATE` + emit 事件。

**投递能力 lazy 补齐**（照 `EmployeeService.ensureQr` 现成范式：`qrPending` 并发去重 + `qrFailedAt` 5 分钟退避）：

- `ensurePluginConfig(employeeId)` → `ContactWayService.resolveForMember(userid, { statePrefix: 'ap_', scene: 1 })` → 无 `qr_code` 属正常路径（**不得按失败回删**）→ 写 `Employee.pluginConfigId` + 落 `LiveCode(scene=1, qrUrl=null)`
- `ensureQr(employeeId)` 保持现状（scene=2），作为兜底通道

`ContactWayService.resolveForMember` 加 `opts.scene?: 1 | 2`（默认 2，零回归），scene=1 分支跳过 `getContactWay` 取 qr_code；返回签名随之变 `qrUrl: string | null`（波及 `EmployeeService.ensureQr` / `KfReplyActionsService.maybeSendContactCard` / admin `LiveCodeListPage` 三处调用方，见 §9.10）。

### 3.3 接口契约

```
GET  /employees/advisor?source=STAFF_PAGE|REDEEM     # OptionalUserJwtAuthGuard（照 assistant 先例）
→ { advisor: { id, name, title, bio, avatar },
    assignment: { id, assignedAt, source, sticky, canRotate, rotateRemaining },
    delivery: { mode: 'PLUGIN' | 'QR', configId?, qrUrl?, buttonText? } }

POST /employees/advisor/rotate                       # 需登录或有效 anon-id
→ 同 GET 结构（新 assignment；超限 → 业务异常 ADVISOR_ROTATE_LIMIT）

GET  /employees                                      # 保留，语义收窄：仅 admin/后台探针用
```

**匿名主体升级**：`GET` 先按 `USER:userId` 查，未命中再按 `ANON:anonId` 查；命中 anon 记录且此时已登录 → 原地把 `subjectType/subjectId` 改为 USER（幂等，`updateMany where status=ACTIVE`）。小程序 `App.vue` 已做微信静默登录，因此绝大多数请求有 userId，anon 只兜前几百毫秒。

**限流**：`GET /employees/advisor` 60/min、`rotate` 5/min（`@Throttle`，全局基线 100/min）。

**admin 侧**（`employee.router` + 列表页）：员工列表加列「在跟客户 / 30 天新增好友 / 承接上限 / 接新客」+ 行操作「分配记录」抽屉（明细 + 强制改派 + 收回）；`wecomUserid` 变更时同步清 `pluginConfigId`（现只清 `qrUrl/contactWayConfigId`）。

### 3.4 事件与指标（免迁移）

`event-catalog.ts` 加两条（`EVENT_CATALOG` 是 String + zod，加类型零迁移）：

| type                         | category  | payload                                                                         |
| ---------------------------- | --------- | ------------------------------------------------------------------------------- |
| `lifecycle.advisor_assigned` | lifecycle | `{ employeeId, source, subjectType, reason, activeAssignments, newFriends30d }` |
| `lifecycle.advisor_rotated`  | lifecycle | `{ fromEmployeeId, toEmployeeId, subjectType, rotateIndex }`                    |

指标口径（**运营过程指标，不进北极星**）：

- **分配覆盖率** = ACTIVE 分配客户数 / 期间访问顾问场景的客户数
- **分配→加好友转化** = 有 `lifecycle.friend_added` 且 `utm_source like 'ap_%'|'emp_%'` 的客户数 / 分配数（按顾问维度可出榜）
- **均衡度** = 各顾问 activeAssignments 的变异系数（偏离 1 即失衡，用于调权重）

> ⚠️ 红线自查：vision §1 红线 10「不用加粉率/群发打开率/优惠券核销率作为核心成功指标」。上述"分配→加好友转化"**只作顾问班组的运营诊断**，不得进北极星/考核；`mvp.md` 的"包裹卡加粉转化 ≥25%"同属漏斗过程值，本方案不改其定位。

### 3.5 归因兜底（state 之外的第二条路）

插件路径 state 是否回传**必须真机验证**（backlog 已标注；社区实测 scene=2 config_id 走插件弹层 **state 为空**）。因此归因设计成三路互备，任一路成功即闭环：

1. **state 命中**（主路径）：`external-contact.service.handleAdd` 按 state 查 `LiveCode`（`ap_`/`emp_` 前缀均可）→ `Contact.utmSource`
2. **unionid 反推**（兜底，本方案新增价值）：加好友回调本来就 fire-and-forget 触发 `oneidMerge.syncExternalContact` → `Contact.unionId` → `User` → 该 User 的 ACTIVE `AdvisorAssignment` → 反写 `Contact.ownerEmployeeId`（仅空写，不踩 admin 改派）。**分配记录让归因不再单靠 state**
3. **插件回调**（弱信号）：`completemessage` `errcode=0` 返回 `name/headurl`，前端上报 `/employees/advisor/plugin-result` 记审计，仅作对账不作归属依据（name 非稳定键）

**对偶方向：OWNER 固定（2026-11-12 落地）**——上面路 2 的反向补全：客户**已有**企微归属顾问时，小程序分配单固定为该顾问，保证「小程序展示的顾问」与「KF 转人工知会的顾问」（§3.6 L1 OWNER）是同一个人。落点 `AdvisorAssignService.alignContactOwner`（resolve 内、粘性检查前，仅 USER 主体）：`Contact.userId` 直接外键优先 + `unionid` 字符串匹配兜底（OneID 两条归并路都写 userId）→ 命中在职顾问则无单建 `reason=OWNER` 单、有单指向他人则旧单 REPLACED/`endedReason=OWNER_ALIGN` 后新建；不适用（无归属/顾问停用/已指向/冷却窗内被换人或 admin 改派下台）返回 null 走原粘性/负载分配。负载打分自此只兜底无归属客户。**路 2（unionid 反推）本身仍未实现**，Phase C 事项。

### 3.6 KF 转人工分流——知会模式（2026-10-26 三轮拍板并入）

**问题**（§1.4）：现有 `escalateAndReply` 把一切升级都做成「转接待」——会话切走、AI 停服、话术依赖 msg_code、二维码必 95018。而升级目标若是**专属顾问**（销售），正确动作不是接管会话，而是「告知客户 + 派单给顾问 + AI 继续服务」。

**(a) 两个动作**

|                 | 知会模式 NOTIFY（新，默认）                                                                                            | 接管模式 TRANSFER（保留 = 现状） |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| trans 转接待    | **不调**（service_state 保持 0/1）                                                                                     | 调（2→3 指定人 / 2 待接入池）    |
| 会话/联系人状态 | **不动**（AI 继续全流程服务）                                                                                          | 置 ESCALATED                     |
| 话术通道        | 普通 `sendText`（不再依赖 msg_code / 20 秒窗口）                                                                       | `send_msg_on_event`              |
| 二维码引导      | 照发（state=1 不受 95018 限制，known issue 根治）                                                                      | 必然失败（现状缺陷）             |
| 顾问侧          | ESCALATION 任务 + 企微应用消息；顾问经企微好友私聊联系客户（KF 会话内不可见，接手靠任务 + 侧边栏交接摘要 HandoffPage） | 同左 + 可在 KF 内直接接管会话    |
| upgradeService  | 照调（为客户设置专属专员，与转接状态正交，客户侧获得顾问入口）                                                         | 现状照调                         |

**(b) 分流规则（拍板：按目标分）**——`escalateAndReply` 选人后判定：

```
合规拦截（complianceBlocked）                        → TRANSFER（红线保守）
候选命中 OWNER（将来含 ASSIGNED，Phase C）            → NOTIFY
候选命中 SKILLS 且无 OWNER                           → TRANSFER（无归属承诺，须即时人工）
仅 DEFAULT / POOL                                    → TRANSFER
routeIntent=AFTERSALE 且 KF_AFTERSALE_TRANSFER=true  → 强制 TRANSFER（默认 false=NOTIFY）
```

**流失例外（2026-10-28 并入）**：客户删除好友（`del_external_contact` 事件，`Contact.metadata.lostExternalAt` 流失标记）后升级转人工，**跳过 OWNER 不走知会**——好友关系已解除，知会/转接原顾问是错误路由，直接按 SKILLS/DEFAULT/POOL 真转。回流（再加好友）由 add 事件清标记，归属路由自动恢复；归属本身（`ownerEmployeeId`）不清，历史归因与任务派单依据保留。

设置项（settings-catalog kf 组）：

| key                       | 默认     | 说明                                                                                                                                 |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `KF_AFTERSALE_TRANSFER`   | `false`  | 售后/投诉意图强制真转接待（false = 同样知会归属顾问）                                                                                |
| `KF_ADVISOR_NOTIFY_REPLY` | 内置话术 | 知会话术模板，占位符 `{name}`；默认「已为您通知专属顾问{name}，TA 会尽快与您联系；您也可以长按下方二维码提前加上 TA，方便随时沟通~」 |

**(c) 实现落点**（实现参考，不展开代码）

- `transferToHuman` 加 `opts.mode: 'NOTIFY' | 'TRANSFER'`（默认 TRANSFER 零回归）：NOTIFY 时只跑 `buildCandidates` + 接待状态过滤返回 `target`，**跳过 trans 与 kfServiceState 回写**；或抽独立 `resolveTarget`，二选一由实施定
- `escalateAndReply` 按 (b) 分流；NOTIFY 分支：sendText 话术 → `maybeSendContactCard`（此时必然可达）→ `upgradeService` 照调 → 落库（**不置 ESCALATED**，escalationReason 照记，`internalNote` 标 `mode=NOTIFY`）→ `dispatchHandoff`（payload 加 `mode: 'NOTIFY'`）
- 任务沿用 `taskType='ESCALATION'` + `sourceType='KF_ESCALATION'` + 幂等键 `sessionId:resetAt`（重复知会不重复派单），**不改 `CopilotTaskTypeSchema`**；admin 任务面板按 `payload.mode` 区分展示「顾问知会 / 转人工交接」
- 会话状态不动 → 后续轮次自然走 AI 全流程，无需接续逻辑；不进 reclaim 链路（其只对 state=2/3 生效），回收压力随知会占比下降

**(d) 顺带闭环的已知缺陷**：`kf-reception-flow.md` §11「二维码引导转接后必 95018」——知会路径根治（state=1 图片可达）；TRANSFER 路径（合规/POOL）仍受限于企微状态机，原「方案 A（二维码挪到转接前）」保留为后续可选项，不在本方案范围。

**(e) 风险与运营变化**

- 「稍后联系」无 SLA 硬保障 → 话术写「会尽快」不承诺时限；顾问未响应无自动升级（V1 不做，留观察项）
- 顾问在 KF 会话内看不到会话，工作方式变为任务驱动 + 侧边栏交接摘要，需同步运营
- LLM prompt 侧：`turn.escalateToHuman` 的转接话术语义从「转接中」改为「已通知顾问」，生成层提示词实施时同步微调（实现细节）

**(f) 验收（Phase 0）**

- 有归属客户触发升级 → `service_state` 不变、会话/联系人**不置 ESCALATED**、话术与二维码均普通通道送达、ESCALATION 任务落库（payload.mode=NOTIFY）、顾问收到企微通知
- 客户紧接着再发消息 → AI 正常全流程接待（会话未切换）
- 无归属客户（仅 DEFAULT/POOL 候选）→ 走原真转链路，行为与现状一致
- 合规拦截 → 永远真转
- `KF_AFTERSALE_TRANSFER=true` 时售后意图 → 真转；默认 false → 知会
- 重复触发知会 → 任务幂等不重复派单

---

## 4. 六元组（vision §23，排期过审用）

| 维度 | 内容                                                                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ |
| 实体 | 新表 `AdvisorAssignment`（客户-顾问关系）；`Employee` +3 字段；`LiveCode` +scene、qrUrl 放开可空                               |
| 事件 | `lifecycle.advisor_assigned` / `lifecycle.advisor_rotated`（event-catalog 扩类型，免迁移）                                     |
| 触发 | 客户进入顾问场景（顾问页/核销成功页）→ 同步 resolve（**被动，无自动触达**）；KF 升级触发时按目标分流进知会模式（§3.6）         |
| 动作 | 展示顾问 + 拉起企微加好友（客户主动点击）；知会模式 = 向**顾问**派单通知（对内动作），对客户零自动发送；无任何系统自动触达客户 |
| 权限 | 复用 `employee:read`（admin 侧）；小程序侧 = 本人主体（user JWT 或 anon-id），无新增权限面                                     |
| 指标 | 分配覆盖率 / 均衡度 / 分配→加好友转化（过程指标，非北极星，见 §3.4 红线注）                                                    |

**红线自查**：

| 红线                          | 结论                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| P1 发送人工确认               | 不涉。插件是**客户**点击加好友，系统不发送任何消息；知会模式的企微应用消息发给**员工**（顾问）而非客户，同不涉 |
| 红线 10 考核不倒退            | 加粉转化只作运营诊断，不进北极星（§3.4）                                                                       |
| 数据隔离                      | assignment 只按主体返回；rotate 校验主体一致；admin 抽屉走 `employee:read`                                     |
| 不做"系统自动加好友/自动触达" | 全链路被动响应，无 Cron 主动发起                                                                               |

---

## 5. 分阶段落地

### Phase 0 —— KF 知会模式（先行，零迁移，独立于分配）✅ 已落地（2026-10-26，待真机验证）

转人工分流落地（§3.6），改动以减法为主（知会路径**去掉 trans 依赖**），不碰 reclaim 与状态机：

1. `settings-catalog` kf 组新增 `KF_AFTERSALE_TRANSFER`（默认 false）、`KF_ADVISOR_NOTIFY_REPLY`（知会话术模板）
2. `transferToHuman` 加 `opts.mode`（默认 TRANSFER 零回归）或抽 `resolveTarget`；`escalateAndReply` 按 §3.6(b) 分流
3. spec 更新：`kf-reply-actions.spec` / `kf.tools-reply.spec` / `kf.route-dispatch.spec` 增补知会分支用例
4. 验收：§3.6(f)

> 知会模式用现有 `Contact.ownerEmployeeId` 作「专属顾问」依据，不依赖本方案 Phase A 的分配表——两条线互不阻塞；Phase C 落地后分流自动扩展到 ASSIGNED 候选。

### Phase A —— 分配与粘性（零企微依赖，先落）✅ 已实现（2026-10-27）

1. 迁移（§3.1，一次）+ shared schema（`AdvisorAssignmentSchema`、`RotateAdvisorSchema`）
2. `AdvisorAssignService`（候选池/score/上限/粘性/lazy 主体升级/partial unique 并发）+ 单测（**≥14 例**：新分配/粘性命中/顾问停用重分配/上限剔除/池耗尽两策略/同分 tie-break/并发冲突重查/配额超限/排除近期被换下/匿名升级/临时主体不落库/score 快照正确/权重可配/无投递能力剔除）
3. `GET /employees/advisor` + `POST /employees/advisor/rotate`（OptionalUserJwtAuthGuard + Throttle）
4. 小程序：`api/advisor.ts`；`pages/staff/index.vue` 改「我的专属顾问」单卡（含换人按钮 + 剩余次数）；`redeem.vue` 顾问卡改调新端点（删 `.find(e => e.qrUrl)`）
5. admin：员工列表 4 列 + 分配记录抽屉；`wecomUserid` 变更清 `pluginConfigId`
6. 事件打点 + `settings-catalog` 新增 `advisor` 组

> Phase A 的投递仍是**现有二维码**（`delivery.mode='QR'`）。**先解决"分给谁"，再解决"怎么加"** —— 两者无依赖，出货风险隔离。

### Phase B —— 联系我插件（门控默认关，真机验证后开）✅ 已实现（2026-10-27，门控待真机）

1. `LiveCode.scene` + `qrUrl` 可空 + `Employee.pluginConfigId`（与 Phase A 同一次迁移，见 §3.1）
2. `ContactWayService.resolveForMember({ scene: 1, statePrefix: 'ap_' })` + `ensurePluginConfig`
3. `ContactWayService` 单测补：scene=1 不返回 qr*code 时正常落库、scene 前缀隔离（不串到 `emp*`）、**二次 resolve 不重复创建 config_id**（§9.10 幂等形态）
4. 小程序：`manifest.config.ts` 加 `mp-weixin.plugins.contactPlugin`；`pages/staff/index.vue` 页面 json `usingComponents.cell`；`AdvisorCell.vue` 封装（PLUGIN/QR 双模 + `completemessage` 上报 + 失败自动降级 QR）
5. `ADVISOR_PLUGIN_ENABLED` 默认 **false**；真机验证项见 §6

### Phase C —— 归因兜底 + 度量 + KF 收敛（择期）

1. unionid 反推归属（§3.5 路 2）
2. 三指标看板（admin「经营洞察」）
3. **KF 选人收敛**：`KfEscalationRouterService.buildCandidates` 引入 `AdvisorAssignService` 作为 L1.5 候选（`OWNER → ASSIGNED → SKILLS → DEFAULT`），使"小程序分的顾问"与"KF 知会的顾问"是**同一个人**；知会分流（§3.6）同步扩展到 ASSIGNED 候选（Phase 0 只认 OWNER）。⚠️ 改的是转人工主链路，须独立回归（`kf-escalation-router.service.spec.ts` 5 例 + `kf.route-dispatch.spec.ts` 3 例 + §3.6 知会分支用例）

---

## 6. 真机验证清单（Phase B 闸门，未过不开开关）

| #   | 前置                                         | 操作                           | 预期                                                            |
| --- | -------------------------------------------- | ------------------------------ | --------------------------------------------------------------- |
| V1  | 插件已在管理后台添加；`ap_` config_id 已生成 | 微信内打开小程序顾问页         | 出现插件按钮（非二维码）；点击拉起加好友半屏                    |
| V2  | 同上                                         | 未加过好友的微信账号点击并添加 | `add_external_contact` 回调 **State 是否 = ap_xxx**（核心断言） |
| V3  | V2 结果                                      | 若 State 为空                  | unionid 反推路径（§3.5 路 2）能否补上 `ownerEmployeeId`         |
| V4  | 已是好友的账号                               | 点击插件按钮                   | `completemessage.errcode = -3006`，展示二维码兜底不报错         |
| V5  | config 被删/无客服人员                       | 点击                           | `-3008` → 前端降级 QR 兜底，不白屏                              |
| V6  | 企业微信内打开小程序                         | 进顾问页                       | 插件不渲染（文档：企微环境不支持）→ 直接 QR                     |
| V7  | H5 预览                                      | 进顾问页                       | 直接 QR（`uni.previewImage`），无报错                           |

**归因结论回填**：V2/V3 结果决定 `ADVISOR_PLUGIN_ENABLED` 是否可置 true，以及 §3.5 哪条路是主路径 —— 记入 `docs/ops/wecom-e2e-checklist.md` B 组新增条目。

---

## 7. 待拍板决策点（排期时先答）

1. **主体锚优先级**：未登录用户按 `anonId` 分配是否可接受（首屏几百毫秒内可能分给 anon，登录后 lazy 升级）？或要求必须登录才分配、未登录只展示"登录后为您分配专属顾问"？（当前方案：前者）
2. **池耗尽策略默认值**：`ALLOW`（放宽，不丢转化）vs `BLOCK`（守承诺，导流公域客服）？
3. **换人扣除谁的成本**：换人算被换下顾问的一次"拒绝"（进均衡惩罚）还是纯客户行为（不计）？（当前方案：不计，仅 30 天排除）
4. **`acceptingNew` 与 `isActive` 是否合并**：保持两个开关（临时满员 vs 停用）还是只留 `isActive` + 上限？（当前方案：两个都要，语义不同）
5. ~~**KF 收敛时机**（Phase C）：是否接受动转人工主链路？~~ **已拍板**（2026-10-26 三轮）：并入本方案——Phase 0 先行知会模式（§3.6，按目标分流，不动无归属链路），Phase C 再收敛候选链。

**第三轮拍板补记（2026-10-26）**：转人工分流依据=**按目标分**（有归属顾问→知会；DEFAULT/POOL→真转；合规拦截→永远真转）；售后是否强制真转为可配置项（`KF_AFTERSALE_TRANSFER`，默认 false=知会）。

---

## 8. 明确不做

- ❌ 客户自助浏览全部顾问挑人（击穿均衡 + 破坏"专属"语义；admin 仍可看）
- ❌ 按人气/颜值/成单率排序推荐（制造头部集中，与均衡目标相反）
- ❌ 微信「获客助手」（PRD D6：计费，转化验证后再议）
- ❌ 系统自动加好友/自动发欢迎语之外的触达（P1 红线）
- ❌ 回填历史"谁接待过我"（KF 的 `servicerUserId` 与 assignment 语义不同，不合并；只做 forward-only）
- ❌ 多租户/按商家隔离（单实例售卖形态）
- ❌ 顾问响应时长入分（V1 无数据源；`servicerUserId` 有台账但非小程序链路）

---

## 9. 实施注意事项（已知坑）

1. **`LiveCode.qrUrl` 放开可空是破坏性 schema 变更**：`livecode.service.ts`（创建/更新）、admin `LiveCodeListPage` 的 `<Image src>` 需兼容 null（否则渲染空 src 告警）
2. **scene=1 取不到 `qr_code` 是正常路径**：`resolveForMember` 现有 catch 分支会 `delContactWay` 回删孤儿——scene=1 必须走独立分支，否则每次都会创建-回删，永远拿不到 config_id
3. **`qrUrl` / `contactWayConfigId` / `pluginConfigId` 三者一致性**：`wecomUserid` 变更时必须同时清空三个（现只清两个）
4. **插件版本锁 `1.4.3`**（官方文档现值）；换版本需回读文档确认组件属性未变
5. **`state` ≤30 字节**：超长 userid 会撞（不同 userid 前 20 位相同即冲突）→ scene=1 **定死** `ap_${sha1(userid).slice(0,12)}`，人类可读标识存 `LiveCode.name`；既有 `emp_` 的同规则撞码隐患另行观察，不本方案处理
6. **partial unique index 必须手写进迁移**（Prisma schema 不支持），且 `prisma migrate dev` 生成的空迁移需手动补 SQL
7. **分数会漂**：`activeAssignments` 是实时计数，同一客户的粘性查询不重算；只有**无主**主体才走 score —— 防止"存量客户被后来的低负载顾问抢走"
8. **lazy 重分配要幂等**：顾问停用时若同一客户并发两次请求，两次都判 REVOKE + 分配，靠 partial unique + P2002 重查收敛（不要用 Redis 锁，跨实例更脆弱）
9. **`@CurrentUser()` 在 OptionalUserJwtAuthGuard 下可能为 undefined**（照 `assistant.controller` 写法 `user?.type === 'user'` 判类型），不要直接 `user.id`
10. **`resolveForMember` 幂等判断对 scene=1 不成立**：现有 `if (existing?.qrUrl)`（`contact-way.service.ts`）在 qrUrl=null 时判 falsy → scene=1 活码**二次 resolve 会重复创建 config_id**，须按 scene 分支改 `if (existing)`；返回签名变 `qrUrl: string | null` 波及 `ensureQr` / `maybeSendContactCard` / admin `LiveCodeListPage` 三处；Phase B.3 单测须覆盖「scene=1 二次 resolve 不重复创建」
11. **匿名升级并发边角**：partial unique 按 `(subject_type, subject_id)` 分键，ANON 与 USER **可同时 ACTIVE**（同一人重复产生 anon-id 的场景）；升级前先查 USER 主体是否已有 ACTIVE——已有则将 anon 记录置 REVOKED，而非原地升级

---

## 10. 验收（Phase A）

- 同一 userId 连续 5 次 `GET /employees/advisor` → `assignment.id` 恒等（粘性）；DB 只有 1 条 ACTIVE
- 3 个新客户 → 3 位顾问各 1（负载均衡）；给顾问 A 加 `maxActiveCustomers=1` → 第 2 个客户不会分给 A
- `rotate` 3 次成功、第 4 次 `ADVISOR_ROTATE_LIMIT`；被换下的顾问 30 天内不再出现
- 停用顾问 A（`isActive=false`）→ 其名下客户下次请求自动换人 + `lifecycle.advisor_rotated` 落库
- 匿名访问（无 token 带 anon-id）→ 分配成功；随后带 user JWT 请求 → 同一条记录升级为 USER 主体，`assignment.id` 不变
- 核销页顾问卡显示的是**分配给我的顾问**（非列表首位）
- admin 员工列表 4 新列数值与实际一致；分配记录抽屉可改派/收回

> KF 知会模式验收见 §3.6(f)（Phase 0，先于本节执行）。
