# 管理后台信息架构与权限模型重构 —— 实施记录

> 状态：**已实施并完成真机验证（2026-10-25）** · 方案评审记录见文末「与原方案的偏差」
> 验收：shared 94 测试全绿 / api 912 测试全绿 / admin 11 测试全绿 / 三包 tsc 零错 / admin vite build 通过
> 数据库迁移已在本地 postgres 执行，启动自检 + 9 项端到端权限验证全部通过（见 §二）

---

## 一、落地结果

### 1.1 信息架构（9 组 → 8 组折叠 + 2 顶级叶子，页面 44 → 41）

```
工作台                    /dashboard            登录即可

经营洞察助手              /agent-chat           agentchat:read   ← 提为顶级（老板高频）

客户                      contact / segment / contacttag
  客户管理 / 客户分群 / 客户标签 / 客户记忆
交易                      order / product / externalOrder
  订单管理 / 商品管理 / 公域订单
会员与积分                points / level / gift / coupon
  会员积分 / 会员等级 / 礼品管理 / 兑换卡 / 发卡记录
内容与获客                content / moment / campaign / article / livecode / material
  素材库 / 内容任务 / 风格模板 / 朋友圈内容 / 计划群发 / 资讯管理 / 活码管理 / 增长物料
客服与销售                kf / copilottask / copilot / styleTraining
  客服会话 / 客服账号 / 销售任务 / Copilot 报表 / 语气风格
AI 与自动化               llmconfig / agentprofile / agentpipeline / agenttrigger /
  知识库 / AI 用量 / 执行审计                              knowledge / llmusage / agentrun
  LLM 接入 / Agent 配置(含工具清单 Tab) / 接待管线 / 定时触发器 / 知识库 / AI 用量 / 执行审计
渠道与集成                wecom_config / employee
  企微应用 / 员工管理
系统设置                  （ItemGroup 二级分区）
  ─ 运维        系统体检 / 平台参数 / 企微消息记录 / 企微事件记录
  ─ 账号与权限   管理员 / 角色权限
```

相对原状态的迁移：

| 动作     | 内容                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------ |
| 提为顶级 | 经营洞察助手（原埋在「经营洞察」折叠组）                                                               |
| 组内迁移 | 知识库 / AI 用量 / 执行审计 → AI 与自动化；Copilot 报表 → 客服与销售；消息/事件记录 → 系统设置·运维    |
| 解散组   | 「经营洞察」组（4 项各归其位）                                                                         |
| 页面合并 | `/copilot` + `/copilot-analytics` → `/copilot`（双 Tab）；`/agent-tools` → `/agent-profiles`（双 Tab） |
| 菜单摘除 | `/landing-stats`（如故自身获客数据，非商家经营数据；路由保留供内部排查）                               |

### 1.2 权限模型（判定链收敛为一条）

**新规则**：菜单项可见 ⇔ 用户持有该页主资源的 `:read`。

- 删除全部 **26 条 `menu:*`** 权限（含 7 条组权限、19 条叶子权限）
- 新增 **6 条**页面资源权限：`agentchat:read`、`system:read`、`kf:read`、`kf:write`、`copilot:read`、`landingstats:read`（`material:read` 复用已有）
- 平台参数拆域：`setting:read/update` → `setting:{base,channel,ai,kf,rules}:read/update`（10 条）
- 清理僵尸权限 12 条：`agent:*`、`landinglead:*`、`user:*`(4)、`wecom:*`(4)、`setting:create/delete`

**权限总数** 139 → **115**（真机执行后实测：删 26 条 menu:\* + 2 条旧 setting + 12 条僵尸，增 16 条）。

### 1.3 补上的鉴权缺口（7 处）

| 文件                                         | 原状态                                                                                | 现状态                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `wechat-kf/trpc/wechat-kf.router.ts`         | 16 个 procedure 仅 `protectedProcedure`（登录即可读写全部客服会话、以 AI 身份发消息） | 读 `kf:read` / 写 `kf:write`；内置 CRUD 经 `trpc.helper` 新 `permissions` 选项挂 `contact:read` / `contacttag:write` |
| `landing-track/trpc/landing-stats.router.ts` | 5 个 `protectedProcedure`                                                             | `landingstats:read`                                                                                                  |
| `dashboard/trpc/dashboard.router.ts`         | `getStrategyStats` / `listSendEvents` 登录即可                                        | `copilot:read`（`getOverview` 保持登录即可——工作台全员可见）                                                         |
| `wecom/trpc/wecom.router.ts`                 | `message.*` / `event.*` 是 `publicProcedure`（**未登录**可查）                        | `event:read`                                                                                                         |
| `admin/trpc/admin.router.ts`                 | `getMany` 是 `publicProcedure`                                                        | `admin:read`                                                                                                         |
| `role/trpc/role.router.ts`                   | `getMany` 是 `publicProcedure`                                                        | `role:read`                                                                                                          |
| `permission/trpc/permission.router.ts`       | 3 个 `publicProcedure`                                                                | `role:read`                                                                                                          |

`createCrudRouter` 新增 `permissions` 选项（`trpc.helper.ts`）：

```ts
permissions: {
  getMany: { resource: 'event', action: 'read' },
  getOne:  { resource: 'event', action: 'read' },
}
// 优先级：permissions 映射 > protected* 布尔开关 > public
```

### 1.4 平台参数分域

| 配置域    | 分组                                                | 权限                          | 谁负责      |
| --------- | --------------------------------------------------- | ----------------------------- | ----------- |
| `base`    | `base` `storage`                                    | `setting:base:read/update`    | 超管 / 运维 |
| `channel` | `miniapp` `wepay` `wecom` `sidebar`                 | `setting:channel:read/update` | 超管 / 技术 |
| `ai`      | `llm` `embedding` `industry` `aibot`                | `setting:ai:read/update`      | AI 负责人   |
| `kf`      | `kf`（29 项）                                       | `setting:kf:read/update`      | 客服主管    |
| `rules`   | `points` `lifecycle` `profile` `content` `campaign` | `setting:rules:read/update`   | 运营        |

- `SettingGroupDef` 新增 `domain` 字段（16 组全部声明）
- `settings.router` 的 `groups` / `getGroup` / `saveGroup` 改为动态域校验（判定逻辑抽到 `settings-permission.ts` 纯函数 + 18 条单测）
- 前端 Tab 按权限裁剪：客服主管只看到「配置总览」「客服策略」，且无权 Tab 直接输 URL 会回落总览

**Tab 重排**（高频/低风险在前）：

```
配置总览 → 客服策略(kf) → 业务规则(rules) → AI 参数(ai) → 微信生态(channel) → 基础与存储(base)
```

`/settings/business` 保留重定向到 `/settings/rules`（历史书签兼容）。

### 1.5 角色勾选树重写

从「按数据库 resource 平铺 30 组」改为 `GRANT_GROUPS` 定义的「业务分组 → 资源 → 动作」三层 Collapse：

```
▾ 客户                                     2/8
    ☑ 客户管理                      [查看]
    ☐ 客户分群                      [查看] [新建] [编辑] [删除]
    ☑ 客户标签                      [查看] [打标/代处理]
▾ 系统设置                                 3/22
    ☑ 平台参数 · 客服策略            [查看] [编辑]
    ☐ 平台参数 · 渠道凭据（小程序/支付/企微/侧边栏） [查看] [编辑]
```

- 勾资源 = 该资源全部动作；组标题可整组勾选（半选态）
- 不再出现 `menu:commerce`、`wecom（旧）`、`landinglead` 这类代号
- 权限记录缺失的资源会标「权限记录缺失，请先执行 seed」
- DB 有但未纳入勾选树的权限在底部黄条列出（迁移期兜底）

### 1.6 单一来源与漂移防护

`infra/shared/src/admin-nav.ts` 一处定义，三处派生：

| 消费点                    | 如何派生                                                                         |
| ------------------------- | -------------------------------------------------------------------------------- |
| `AdminLayout.tsx` 菜单    | `ADMIN_NAV` → antd Menu items（组/sections/叶子）                                |
| `App.tsx` 路由            | `ADMIN_NAV_PAGES` × `PAGE_ELEMENTS` 组件映射 → `<Route>` + `<RequirePermission>` |
| `PermissionCheckboxGroup` | `GRANT_GROUPS` → 三层勾选树                                                      |

三道校验：

1. **`admin-nav.spec.ts`**（静态）：路由 key 唯一、组 key 不与页面重名、`section` 必须在组声明中、**页面上每个 permission 都在 `GRANT_PERMISSIONS` 里**（否则角色页勾不到 → 永久不可见）
2. **`admin-nav-migration.spec.ts`**（静态）：迁移映射的目标权限均可授予、全是 `:read`（不擅自提权）、组权限迁移后不丢页面
3. **`AdminNavConsistencyService`**（启动期，查库）：`ADMIN_NAV`/`GRANT_GROUPS` 声明了但 DB 没有 → ERROR；DB 有但无人引用 → WARN 列出

另有 **`apps/admin/src/test/admin-routes.spec.ts`**：扫 `App.tsx` 源码校验「每个菜单页都有路由元素」「没有孤儿路由元素」。已实测：删掉 `/knowledge` 的路由元素后测试立即失败。

### 1.7 路由级守卫

新增 `RequirePermission`（`shared/auth/RequirePermission.tsx`）：直接输无权限 URL 显示 403 Result 页而非白屏。与菜单共用 `canSeeNavPage`，保证「菜单能看到的，进来一定有权限」。

> 前端守卫仅 UX 层，真正边界在后端 `permissionProcedure`。

### 1.8 配置页文案治理

- **AI 参数页**顶部说明：「本页是全局兜底模型，多接入在 LLM 接入页维护」
- **微信生态页**顶部说明：「这里填调用企微 API 的凭据；接收回调的 Token/AESKey 在企微应用页」
- **保存确认**从固定文案改为列出本次实际变更的字段名（防误改敏感项不自知）

---

## 二、验证

### 2.1 自动化测试

| 项目                                   | 结果                                        |
| -------------------------------------- | ------------------------------------------- |
| `pnpm --filter @meiliclub/shared test` | **94 passed**（+8 admin-nav + 8 migration） |
| `pnpm --filter @meiliclub/api test`    | **912 passed**（+18 settings-permission）   |
| `pnpm --filter @meiliclub/admin test`  | **11 passed**（+5 admin-routes）            |
| tsc（shared / api / admin）            | 零错                                        |
| `pnpm --filter @meiliclub/admin build` | 通过                                        |

守卫有效性实测：临时删掉 `App.tsx` 里 `/knowledge` 的路由元素 → `admin-routes.spec.ts` 立即失败。

### 2.2 数据库迁移执行结果（本地 postgres，2026-10-25）

```
迁移前：permissions 139 条 / role_permissions 324 条（已备份至 /tmp/rbac-backup/）

seed：            +16 条新权限（6 页面资源 + 10 配置域）
rbac-migrate-nav：补齐 ops_test 的 segment:read → 删除 26 条 menu:*
手工清理：        删除 setting:read/update（2 条权限 + 5 条角色关联）

迁移后：permissions 115 条
```

**各角色可见菜单页（用 shared `canSeeNavPage` 与前端同一函数实算）**

| 角色        | 迁移前 | 迁移后 | 变化                                                  |
| ----------- | ------ | ------ | ----------------------------------------------------- |
| super_admin | 42 页  | 42 页  | 无                                                    |
| admin       | 42 页  | 42 页  | 无                                                    |
| viewer      | 42 页  | 42 页  | 无                                                    |
| ops_test    | 9 页   | 10 页  | **+「客户分群」**（修复了原「菜单可见但 403」的 bug） |

### 2.3 启动自检

```
[AdminNavConsistencyService] admin 导航与权限表一致（115 条）
```

双向校验无缺失、无僵尸。

### 2.4 端到端权限验证（真实 API + 真实 token，9 项）

| #   | 场景                                   | 期望                                | 实测                      |
| --- | -------------------------------------- | ----------------------------------- | ------------------------- |
| 1   | ops_test 调 `segment.getMany`          | 成功（迁移刚补的权限）              | ✅ 返回数据               |
| 2   | ops_test 调 `order.getMany`            | 403 `order:read`                    | ✅                        |
| 3   | ops_test 调 `settings.groups`          | 空数组                              | ✅ `[]`                   |
| 4   | ops_test 调 `permission.getMany`       | 403 `role:read`                     | ✅                        |
| 5   | ops_test 调 `wechatKf.session.getMany` | 403 `kf:read`（**原先无任何校验**） | ✅                        |
| 6   | 无 token 调 `wecom.message.getMany`    | 401（**原先 publicProcedure**）     | ✅                        |
| 7   | 无 token 调 `admin.getMany`            | 401（**原先 publicProcedure**）     | ✅                        |
| 8   | super_admin 调 `settings.groups`       | 16 组                               | ✅ 16 组，domain 标注正确 |
| 9   | 「仅 setting:kf」临时角色              | 只见 1 组 `kf`；跨域读写被拒        | ✅ 见下方                 |

第 9 项细节（临时创建 kf_lead 角色验证后已删除）：

```
settings.groups          → 1 组：['kf']
settings.getGroup(wepay) → 403 「缺少权限 setting:channel:read（「微信支付」属于 channel 配置域）」
settings.getGroup(kf)    → 成功，36 个字段
settings.saveGroup(wepay, {WX_PAY_MCH_ID:"hacked"}) → 403 「缺少权限 setting:channel:update」
```

即：客服主管改不了支付密钥，且错误提示直接告知缺哪条权限、属于哪个域。

## 三、部署到其他环境

本地已执行完毕。其他实例（测试/生产）按同序执行：

```bash
# 1. 备份（务必先做）
docker exec postgres psql -U xinnix -d wesale -c "\copy (select * from permissions) TO '/tmp/permissions_before.csv' CSV HEADER"
docker exec postgres psql -U xinnix -d wesale -c "\copy (select * from role_permissions) TO '/tmp/rp_before.csv' CSV HEADER"

# 2. seed（只增不删，幂等）
pnpm --filter @meiliclub/database prisma db seed

# 3. dry run，核对「失去的页面」应为空
pnpm --filter @meiliclub/api exec tsx scripts/rbac-migrate-nav.ts

# 4. 执行
pnpm --filter @meiliclub/api exec tsx scripts/rbac-migrate-nav.ts --apply

# 5. 手工清理旧 setting:read/update（脚本不处理，因为它只映射 menu:*）
#    确认已无角色依赖后执行：
#    DELETE FROM role_permissions WHERE "permissionId" IN
#      (SELECT id FROM permissions WHERE resource='setting' AND action IN ('read','update'));
#    DELETE FROM permissions WHERE resource='setting' AND action IN ('read','update');

# 6. 重启 API，启动日志应出现：
#    [AdminNavConsistencyService] admin 导航与权限表一致（115 条）
```

**顺序约束**：seed 必须在迁移脚本之前，否则脚本会因「目标权限不存在」中止（刻意 fail-fast）。
**旧 setting:read/update 的删除必须在迁移脚本之后**，因为脚本依赖读它们来决定展开成哪 5 个域。

## 四、与原方案的偏差

| 原方案                                       | 实际落地                                   | 原因                                                                             |
| -------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------- |
| 新建 `setting:<domain>:read/update` 共 10 条 | ✅ 一致                                    | —                                                                                |
| 新增 `agentTools:read` 独立权限              | ❌ 未加，改为合并页面共用 `agentprofile:*` | P2 决定把工具清单并入 Agent 配置页后，两页拆两个权限反而要勾两遍才能用同一个页面 |
| 删除 `wecom:*`（4 条）                       | ✅ 一致                                    | 已迁 `wecom_config`                                                              |
| 「系统设置」单组 + ItemGroup（方案 A）       | ✅ 一致                                    | antd Menu 的 `type: 'group'` 实现                                                |
| 落地页统计下线                               | ✅ 菜单摘除，路由+权限保留                 | 内部排查仍需，且删权限会让已有角色报错                                           |
| `/copilot-analytics` 合并                    | ✅ `/copilot` 双 Tab + 旧路由重定向        | —                                                                                |
| P2 的 `getDefaultOpenKeys` 修复              | ✅ `resolveNavOpenKeys` 返回全部命中组     | —                                                                                |
| 权限命名收口（方案 A：废弃全部 menu:\*）     | ✅ 一致                                    | —                                                                                |

### 已知遗留

1. **`wechat-kf` 会话级数据隔离**：现在有 `kf:read` 权限的人能看到全部客服会话，没有「只能看自己接管的会话」的过滤。这是原本就没有的能力，不在本次范围。
2. **`landingstats` 权限不在菜单里**，角色页会标「非菜单页，仅供内部排查时直连 URL」。
3. **`wecom.message` / `wecom.event` 的 resource 名仍是 `wecom.message`**（dataProvider resource 名与 tRPC 路由名绑定），只是权限改成 `event:read`。
4. **会话页 `kf:write` 粒度较粗**（接管/发消息/关闭三合一），如需细分再加 `kf:takeover` 等。
5. ~~数据库实测未完成~~ → **已完成**（2026-10-25，本地 postgres，见 §二）。其他环境仍需按 §三 执行。

---

## 五、相关文件

**新增**

```
infra/shared/src/admin-nav.ts                      单一来源（ADMIN_NAV + GRANT_GROUPS + 迁移表）
infra/shared/src/admin-nav.spec.ts                 结构/对齐/判定链测试
infra/shared/src/admin-nav-migration.spec.ts       迁移映射测试
apps/api/src/core/services/admin-nav-consistency.service.ts   启动期双向校验
apps/api/src/modules/settings/settings-permission.ts          分域判定纯函数
apps/api/src/modules/settings/settings-permission.spec.ts     18 条单测
apps/api/scripts/rbac-migrate-nav.ts               一次性迁移脚本（dry-run / apply）
apps/admin/src/shared/auth/RequirePermission.tsx   路由守卫 + 403 页
apps/admin/src/test/admin-routes.spec.ts           菜单↔路由一致性
apps/admin/src/modules/copilot/suggestions/CopilotReportPage.tsx
apps/admin/src/modules/agent-profile/pages/AgentProfilePageWithTools.tsx
```

**改动**

```
apps/admin/src/shared/layouts/AdminLayout.tsx      菜单由 ADMIN_NAV 派生（-280 行硬编码）
apps/admin/src/App.tsx                             路由由 ADMIN_NAV_PAGES 派生
apps/admin/src/modules/role/components/PermissionCheckboxGroup.tsx  重写
apps/admin/src/modules/settings/**                 Tab 裁权 + 文案治理 + 变更确认
apps/api/src/trpc/trpc.helper.ts                   createCrudRouter 新增 permissions 选项
apps/api/src/modules/{wechat-kf,landing-track,dashboard,wecom,admin,role,permission}/trpc/*
apps/api/src/modules/settings/trpc/settings.router.ts
infra/shared/src/{index.ts,settings-catalog.ts}
infra/database/prisma/seed.ts
```
