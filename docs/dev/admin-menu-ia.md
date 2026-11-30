# 管理后台信息架构与权限模型重构方案

> 状态：**待评审** · 产出依据：2026-10-25 代码取证（`AdminLayout.tsx` / `App.tsx` / `infra/shared` / `seed.ts` / 生产库 `permissions` 表实查）
> 范围：admin 菜单组织、页面归属、RBAC 权限判定链、平台参数（`/settings`）分区。不含业务功能改动。

---

## 一、结论摘要

现在的问题不是"菜单项太多"，而是**三个同源漂移**：

| 漂移                         | 表现                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| 菜单 ↔ 权限 ≠ 同源           | 叶子权限一半用 `resource:read`、一半用自造 `menu:xxx`，勾了什么到底能看到什么无法推理          |
| 菜单 ↔ 页面 ≠ 同职责         | 「系统设置」里同时装运维体检、平台参数、账号、角色 4 类互不相关的东西                          |
| 配置页 ↔ 使用权 ≠ 谁负责谁改 | `/settings` 90 个字段共用一个 `setting:update`，给客服主管改话术等于给了微信支付密钥和 LLM Key |

**核心方案**：在 `@meiliclub/shared` 建一份 `ADMIN_NAV` 单一来源（组 → 页面 → 主权限），菜单渲染、角色勾选树、后端漂移自检三处都从它派生；权限判定链统一为"页面可见 ⇐ 该页主资源 `:read`"，废弃 26 条 `menu:*` 权限；`/settings` 权限从"一刀切"改为按 5 个配置域分权。

工作量分 3 批，每批可独立上线；P0 批（菜单迁移 + 判定链统一 + 权限树 UI）约 1.5 人日。

---

## 二、现状盘点（事实）

### 2.1 菜单规模

- 顶级可折叠组 **9** 个 + 顶级叶子 1 个（工作台），叶子页共 **44** 项。
- 定义位置：`apps/admin/src/shared/layouts/AdminLayout.tsx` 的 `menuConfig`（硬编码数组，54 个 key）。
- 路由定义位置：`apps/admin/src/App.tsx`（另一份手写 `<Route>` 清单）。
- **两份清单靠人工同步，无任何编译期校验**——漏改一处就是白屏或死链（历史上 agent-trigger 两页 import 缺失导致全站白屏即此类）。

### 2.2 权限判定链（三套并存）

```
① 菜单可见性：AdminLayout.filterMenuByPermission
     组权限 menu:<group> 整组放行 → 或至少一个叶子 permission 命中
② 页面数据：后端 permissionProcedure(resource, action)
③ 路由访问：无守卫（直接输 URL 即可进入页面骨架）
```

菜单叶子的 `permission` 字段口径不统一（44 项统计）：

| 口径                                  | 项数 | 例                                                                                        |
| ------------------------------------- | ---- | ----------------------------------------------------------------------------------------- |
| 资源权限 `resource:read`              | 14   | `/customers` → `contact:read`、`/orders` → `order:read`                                   |
| 自造菜单权限 `menu:xxx`（无对应 API） | 24   | `/articles` → `menu:articles`（API 却是 `article:read`）                                  |
| 复用他页权限                          | 6    | `/kf/memories` 与 `/customers` 都用 `contact:read`；`/agent-tools` 蹭 `menu:agentprofile` |

### 2.3 生产库权限实况

- `permissions` 表 139 条，其中 `resource='menu'` 占 **26** 条。
- 角色：`super_admin`(139) / `admin`(116) / `viewer`(60) / `ops_test`(9)。

**实证问题：菜单可见但点进去 403**

`ops_test` 角色只有 `menu:customer` + `contact:read` + `contacttag:read`：

```
menu:customer 整组放行
  → 客户管理  contact:read    ✓ 能看能出数据
  → 客户分群  segment:read    ✗ 菜单可见，进入后 API 403 白屏
  → 客户标签  contacttag:read ✓
  → 客户记忆  contact:read    ✓
```

根因：组权限"整组放行"绕过了叶子权限判定。

**实证问题：僵尸权限**（DB 有、代码不用或已废弃）

```
menu:agents、menu:landinglead      ← 页面已删/从未上线
landinglead:read/write             ← 无任何 procedure 使用
user:create/read/update/delete     ← 「小程序用户」页已并入客户聚合页
wecom:create/read/update/delete    ← 已迁 wecom_config
setting:create / setting:delete    ← 语义不存在
```

### 2.4 无鉴权的后端 procedure（真实缺口）

以下页面数据接口挂 `protectedProcedure`（**登录即可调，不校验任何权限**）：

| 模块                                                      | procedure                                                     | 影响                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| `wechat-kf.router.ts`                                     | 全部 **16** 个（会话列表/详情/接管/发消息/关闭/客户记忆读写） | 任何后台账号可直接读写全部客服会话、以 AI 身份发消息 |
| `landing-stats.router.ts`                                 | 5 个                                                          | 落地页数据                                           |
| `dashboard.router.ts`                                     | `getOverview` / `getStrategyStats` / `listSendEvents`         | 营收、Copilot 明细                                   |
| `wecom.router.ts`                                         | `message.*` / `event.*`（`createReadOnlyRouter` 默认 public） | **未登录**即可查企微消息与事件记录                   |
| `admin.router.ts` `role.router.ts` `permission.router.ts` | `getMany` 为 `publicProcedure`                                | 未登录可枚举管理员、角色、全部权限                   |

菜单只能挡住 UI，直接调 tRPC 不受限。**这批要在 P0 一起补**。

### 2.5 平台参数（`/settings`）现状

- 单一入口 `/settings/:tab`，6 个 Tab，**16 个分组 / 90 个字段**（`infra/shared/src/settings-catalog.ts`）。
- `kf` 单组 29 字段（前端已分 5 段展示）。
- 权限：读 `setting:read`、写 `setting:update` —— **全站共用一个**。

字段归属与"谁负责"错位：

| 分组                                                | 字段数 | 实际归属             | 现在挂在哪         |
| --------------------------------------------------- | ------ | -------------------- | ------------------ |
| `base` `storage`                                    | 8      | 基础设施             | 基础与存储 ✓       |
| `miniapp` `wepay`                                   | 13     | 渠道凭据（支付密钥） | 微信生态 ✓         |
| `wecom` `sidebar` `aibot`                           | 13     | 渠道凭据（企微）     | 微信生态 / AI 能力 |
| `kf`                                                | 29     | 客服接待策略         | 微信客服 ✓         |
| `llm` `embedding` `industry`                        | 13     | AI                   | AI 能力 ✓          |
| `points` `lifecycle` `profile` `content` `campaign` | 14     | **业务规则**         | 业务规则 ✓         |

分组本身划分是对的，问题在**权限**：一个 `setting:update` 同时覆盖"改发分倍率"和"改微信支付 API 密钥"。

**配置双写（语义重叠，长期隐患）**

| 平台参数键                        | 同职责的独立实体                         | 关系                                          |
| --------------------------------- | ---------------------------------------- | --------------------------------------------- |
| `LLM_API_URL/KEY/MODEL`           | `LlmConfig` 表（`/llm-configs`）         | LlmConfig 为空时回落平台参数                  |
| `WX_WORK_CORP_ID/SECRET/AGENT_ID` | `WecomConfig` 表（`/wecom`）             | 平台参数供 API 调用，WecomConfig 只供回调验签 |
| `WX_WORK_KF_SECRET/TOKEN/AES_KEY` | `WecomConfig`（KF 回调按 configId 路由） | 同上                                          |

两套并存不是错（回退链有明确设计），但**页面上没有任何一句说明它们的关系**，运营必然填错或重复填。`settings-catalog` 里 `wecom` 组 description 已写"消息接收回调在「企业微信 → 应用配置」按应用维护"，这行字是对的，但只在 help 里、不显眼。

### 2.6 归属错位的菜单项

| 菜单项                          | 现在在       | 应该属于            | 理由                                                 |
| ------------------------------- | ------------ | ------------------- | ---------------------------------------------------- |
| 知识库 `/knowledge`             | 客服与销售   | **AI 与自动化**     | KF / Copilot / 朋友圈 / 内容任务四个场景共用的检索源 |
| 语气风格 `/kf/style`            | 客服与销售   | 客服与销售 ✓        | 但是 AI 训练资产，与知识库同族，二选一               |
| AI 用量 `/llm-usage`            | 经营洞察     | **AI 与自动化**     | 是 LLM 运维数据，不是经营数据                        |
| 执行审计 `/agent-runs`          | 经营洞察     | **AI 与自动化**     | 是定时触发器的执行记录，父子关系被拆到两个组         |
| 采纳率报表 `/copilot-analytics` | 经营洞察     | **客服与销售**      | 与「推荐话术」(同页数据源) 是一家                    |
| 经营洞察助手 `/agent-chat`      | 经营洞察组内 | **顶级独立项**      | 老板最高频入口，埋进折叠组里每次多点一次             |
| 消息记录 / 事件记录             | 渠道集成     | **系统设置 → 运维** | 是日志，不是配置                                     |
| 落地页统计 `/landing-stats`     | 内容与获客   | **建议下线**        | 是如故 Remo 自己的获客数据，商家看不懂也用不上       |

### 2.7 角色勾选 UI 不可用

`PermissionCheckboxGroup.tsx` 按 `resource` 平铺 **30 个分组**，运营看到的是：

```
☐ admin      ☑ 创建 ☑ 查看 ☐ 更新 ☐ 删除
☐ 菜单与页面  ☐ admins ☐ roles ☐ insight ☐ customer ☐ commerce ...  (26 个 action)
☐ wecom（旧） ☐ wecom_config ☐ user ☐ landinglead
```

运营想的是"让小王能看订单、能发货"，看到的却是数据库资源名和 `menu:commerce` 这种内部代号。**这是目前配置权限最容易出错的地方**。

---

## 三、目标信息架构

### 3.1 主方案（推荐，8 个折叠组 + 2 个顶级叶子）

```
工作台                    /dashboard            登录即可

经营洞察助手              /agent-chat           提升为顶级项（老板高频）

客户                      ▾
  客户管理                /customers            contact:read
  客户分群                /segments             segment:read
  客户标签                /customer-tags        contacttag:read
  客户记忆                /kf/memories          contact:read

交易                      ▾
  订单管理                /orders               order:read
  商品管理                /products             product:read
  公域订单                /external-orders      externalOrder:read

会员与积分                ▾
  会员积分                /points               points:read
  会员等级                /levels               level:read
  礼品管理                /gifts                gift:read
  兑换卡                  /coupon-templates     coupon:read
  发卡记录                /coupon-records       coupon:read

内容与获客                ▾
  素材库                  /content-assets       content:read
  内容任务                /content-tasks        content:read
  风格模板                /style-templates      content:read
  朋友圈内容              /moment-drafts        moment:read
  计划群发                /campaigns            campaign:read
  资讯管理                /articles             article:read
  活码管理                /live-codes           livecode:read
  增长物料                /qr-material          material:read

客服与销售                ▾
  客服会话                /kf/sessions          kf:read        ← 新增（现无鉴权）
  客服账号                /kf/accounts          kf:read        ← 新增
  销售任务                /copilot-tasks        copilottask:read
  Copilot 报表            /copilot              copilot:read   ← 合并 analytics
  语气风格                /kf/style             styleTraining:read

AI 与自动化               ▾
  LLM 接入                /llm-configs          llmconfig:read
  Agent 配置              /agent-profiles       agentprofile:read
  接待管线                /agent-pipelines      agentpipeline:read
  定时触发器              /agent-triggers       agenttrigger:read
  工具清单                /agent-tools          agentTools:read ← 独立权限
  知识库                  /knowledge            knowledge:read
  AI 用量                 /llm-usage            llmusage:read
  执行审计                /agent-runs           agentrun:read

渠道与集成                ▾
  企微应用                /wecom                wecom_config:read
  员工管理                /employees            employee:read

系统设置                  ▾
  ─ 运维 ─────────────────────────────────────  ← Antd Menu.ItemGroup
  系统体检                /system               system:read    ← 新增
  平台参数                /settings             setting:*:read
  企微消息记录            /wecom/messages       event:read     ← 从渠道集成移入
  企微事件记录            /wecom/events         event:read
  ─ 账号与权限 ───────────────────────────────
  管理员                  /admins               admin:read
  角色权限                /roles                role:read
```

**相对现状的变化**

| 动作           | 项                                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| 提升为顶级叶子 | 经营洞察助手                                                                                             |
| 组内迁移       | 知识库 / AI 用量 / 执行审计 → AI 与自动化；采纳率报表 → 客服与销售；消息/事件记录 → 系统设置·运维        |
| 权限口径统一   | 24 个 `menu:xxx` → 对应资源 `:read`；新增 `kf:read` / `system:read` / `copilot:read` / `agentTools:read` |
| 建议下线       | 落地页统计（代码保留，从菜单摘除）                                                                       |
| 折叠组数       | 9 → 8（「经营洞察」组解散）                                                                              |

### 3.2 备选：把「系统设置」拆成两个顶级组

若觉得"运维 + 账号权限"同组仍不够清晰，可拆为：

```
组织与权限  ▾  管理员 / 角色权限 / 员工管理
运维        ▾  系统体检 / 平台参数 / 消息记录 / 事件记录
```

代价：顶级组 8 → 9，其中两个只有 3 项。**我倾向上一节的 ItemGroup 方案**（组数不变、语义清楚、员工管理留在渠道组因为它是企微通讯录同步来的），但如果你更看重"权限管理单独成区"，拆开也成立。

---

## 四、权限模型重构

### 4.1 单一来源：`ADMIN_NAV`

在 `infra/shared/src/admin-nav.ts` 新建（与 `SETTING_GROUPS` 同级的目录常量）：

```ts
export interface AdminPageDef {
  key: string; // 路由路径，与 App.tsx 的 <Route path> 严格一致
  label: string;
  icon: string; // @ant-design/icons 名称，前端映射
  /** 页面可见所需权限；null = 登录即可见（仅工作台） */
  permission: string | null;
  /** 该页面内所有可写操作的权限（角色勾选树的细粒度层） */
  actions?: string[];
}

export interface AdminNavGroupDef {
  key: string;
  label: string;
  icon: string;
  /** 组内二级语义分层（可选，映射 Antd Menu ItemGroup） */
  sections?: { key: string; label: string }[];
  pages: AdminPageDef[];
}

export const ADMIN_NAV: (AdminNavGroupDef | AdminPageDef)[] = [
  /* 见 §3.1 */
];
```

**三处消费，从此不再漂移**：

| 消费点                     | 现在                      | 之后                                                                  |
| -------------------------- | ------------------------- | --------------------------------------------------------------------- |
| `AdminLayout.tsx` 菜单渲染 | 硬编码 `menuConfig` 54 项 | `ADMIN_NAV` 派生                                                      |
| `App.tsx` 路由             | 手写 40+ 条 `<Route>`     | 由 `ADMIN_NAV` 派生 `<Route>`（嵌套页如 `/kf/sessions/:id` 显式补充） |
| `PermissionCheckboxGroup`  | 按 resource 平铺 30 组    | 按 `ADMIN_NAV` 渲染"菜单页 → 操作"两层勾选树（见 §4.4）               |

**启动期自检**（`apps/api/src/main.ts` 或 Nest `OnModuleInit`）：

```
ADMIN_NAV 里声明的每个 permission
  → 若 permissions 表不存在 → ERROR 日志 + 启动失败（dev）/ WARN（prod）
permissions 表里存在但 ADMIN_NAV 未引用的
  → WARN 列出（僵尸权限巡检，本次已发现 13 条）
```

规则落成自检后，以后加页面漏加权限会被立刻发现，不必再靠人肉 review。

### 4.2 判定链统一

**新规则（一句话）**：菜单项可见 ⇔ 用户持有该页 `permission`。

```
组可见 ⇔ 组内任一页面 visible      （不再有"组权限整组放行"）
叶子可见 ⇔ user.permissions 含 page.permission
```

具体改动：

1. **删除 26 条 `menu:*` 权限**。菜单不再有自己的权限域，全部落到页面主资源。
2. **组权限 `menu:insight` / `menu:customer` 等 7 条一并删除**。它们"整组放行"是 §2.3 白屏问题的根因，且语义与叶子权限重复。
3. **无 CRUD 资源的页面新建资源**：

| 页面                          | 新权限               | 说明                                                                                                         |
| ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `/agent-chat`                 | `agentchat:read`     | 替代 `menu:agentchat`，与 aibot 身份校验对齐（`aibot.constants.ts` 里 `ADMIN_AGENT_CHAT_PERMISSION` 同步改） |
| `/system`                     | `system:read`        | 替代借用 `setting:read`                                                                                      |
| `/copilot`                    | `copilot:read`       | 现在底层是 `protectedProcedure`，无任何校验                                                                  |
| `/agent-tools`                | `agentTools:read`    | 替代蹭 `menu:agentprofile`                                                                                   |
| `/kf/sessions` `/kf/accounts` | `kf:read` `kf:write` | 现 16 个 procedure 无鉴权，见 §4.5                                                                           |
| `/landing-stats`              | `landingstats:read`  | 替代 `menu:landingstats`                                                                                     |

4. **清理僵尸权限 13 条**：`menu:agents`、`menu:landinglead`、`landinglead:*`、`user:*`（4）、`wecom:*`（4）、`setting:create/delete`。

5. **角色数据迁移脚本**（一次性，`scripts/rbac-migrate-nav.ts`）：

```
旧 → 新 映射表（显式声明，不猜）
  menu:articles      → article:read
  menu:kf            → kf:read
  menu:settings      → setting:base:read + setting:channel:read + ...（5 域全给）
  ...
执行：对每个角色，按其持有的旧 menu:* 权限补齐对应新权限 → 校验 → 删旧权限行
```

保留 `super_admin` / `admin` / `viewer` 现有可见范围不变（迁移脚本保证），避免上线后有人突然看不到菜单。

### 4.3 平台参数分域授权

`setting:read` / `setting:update` 两条 → 按 §2.5 的 5 个配置域拆成 10 条：

| 配置域            | 覆盖分组                                            | 职责人      | 权限          |
| ----------------- | --------------------------------------------------- | ----------- | ------------- |
| `setting:base`    | `base` `storage`                                    | 超管 / 运维 | read + update |
| `setting:channel` | `miniapp` `wepay` `wecom` `sidebar`                 | 超管 / 技术 | read + update |
| `setting:ai`      | `llm` `embedding` `industry` `aibot`                | AI 负责人   | read + update |
| `setting:kf`      | `kf`                                                | 客服主管    | read + update |
| `setting:rules`   | `points` `lifecycle` `profile` `content` `campaign` | 运营        | read + update |

**实现方式（改动很小）**

```ts
// infra/shared/src/settings-catalog.ts：给 SettingGroupDef 加一个字段
export interface SettingGroupDef {
  key: string;
  /** 该分组所属配置域，决定 setting:<domain>:read|update 权限 */
  domain: 'base' | 'channel' | 'ai' | 'kf' | 'rules';
  ...
}

// apps/api/src/modules/settings/trpc/settings.router.ts
groups: protectedProcedure.query(({ ctx }) => {
  const domain = ...;                          // 按用户权限过滤返回的分组
  return SETTING_GROUPS.filter(g => canRead(ctx.user, g.domain));
}),

saveGroup: protectedProcedure.input(...).mutation(({ ctx, input }) => {
  const groupDef = SETTING_GROUPS.find(g => g.key === input.group)!;
  requirePermission(ctx.user, `setting:${groupDef.domain}`, 'update');   // 手写校验，替代静态 permissionProcedure
  ...
})
```

**前端表现**：`/settings` 的 Tab 按域裁权——客服主管登录只看到「配置总览（裁剪后）」「客服策略」两个 Tab，其余不渲染；`SettingsLayout` 的数据加载按可见 Tab 请求（无权限的 `getGroup` 返回 403 跳过，不报错）。

工作量：`settings-catalog.ts` 加 16 行 `domain` 字段 + router 2 个 procedure 改写 + Tab 过滤 20 行。

### 4.4 角色勾选树重写（收益最大的一处）

`PermissionCheckboxGroup` 从"数据库资源平铺"改为"菜单页两层树"：

```
▾ ☑ 客户
     ☑ 客户管理        [查看] [编辑] [删除]
     ☐ 客户分群        [查看] [新建] [编辑] [删除]
     ☑ 客户标签        [查看] [打标]
     ☑ 客户记忆        [查看]
▾ ☐ 交易
     ☐ 订单管理        [查看] [发货] [退款] [取消]
     ...
▾ ☐ 系统设置
   ─ 运维
     ☐ 系统体检        [查看]
     ☑ 平台参数        [基础设施:查看/编辑] [渠道凭据:查看] ...
   ─ 账号与权限
     ☐ 管理员          [查看] [新建] [编辑] [删除] [分配角色]
```

- 勾页面 = 勾该页全部权限（含 `permission` + `actions`）
- 展开可见细粒度，运营默认不用展开
- 组/页面标题完全复用 `ADMIN_NAV` 的中文名，再不用看 `menu:commerce` 这种代号
- 勾选父节点半选态沿用现有 `indeterminate` 逻辑

预估：`PermissionCheckboxGroup.tsx` 重写约 200 行（现有 260 行），逻辑反而更简单。

### 4.5 补鉴权缺口（P0 必做）

见 §2.4。逐条改法：

| 文件                                                      | 改动                                                                                                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wechat-kf/trpc/wechat-kf.router.ts`                      | 16 个 `protectedProcedure` → 读 `permissionProcedure('kf','read')`，写 `permissionProcedure('kf','write')`                                                 |
| `landing-track/trpc/landing-stats.router.ts`              | → `permissionProcedure('landingstats','read')`                                                                                                             |
| `dashboard/trpc/dashboard.router.ts`                      | `getStrategyStats` → `copilot:read`；`listSendEvents` 同；`getOverview` 保持登录即可（工作台所有人可见）                                                   |
| `wecom/trpc/wecom.router.ts`                              | `createReadOnlyRouter('WecomMessage')` / `('WecomEvent')` → 加 `{ protectedGetMany: true, protectedGetOne: true }` + `permissionProcedure('event','read')` |
| `admin.router.ts` `role.router.ts` `permission.router.ts` | `getMany` / `getByResource` 从 `publicProcedure` → `permissionProcedure`（登录接口 `/auth/me` 已返回扁平权限，不需要前端未登录读权限表）                   |

> `permission.getByResource` 被 `PermissionCheckboxGroup` 用于渲染勾选树——改造后该接口需 `role:read` 权限，正好与"进角色权限页"的前置一致。

### 4.6 路由级守卫

现在直接输 URL 能进任何页面骨架（只是数据 403）。

新增 `apps/admin/src/shared/auth/RequirePermission.tsx`：

```tsx
export const RequirePermission = ({ permission, children }) => {
  const { user } = useAuth();
  if (!permission) return <>{children}</>;
  const has =
    user?.roles?.some((r) => r?.slug === 'super_admin') || user?.permissions?.includes(permission);
  return has ? <>{children}</> : <NoPermissionPage />; // 403 页，不跳登录
};
```

`App.tsx` 路由由 `ADMIN_NAV` 派生时，自动包一层 `RequirePermission`。收益：URL 直入不再白屏，用户看到"无权限"而不是加载失败。

---

## 五、配置页专项（用户重点关注）

### 5.1 `/settings` 保留单入口，Tab 重排 + 按域裁权

不做"把配置撒到各业务组的多入口"——同一路由多菜单入口会导致高亮错乱（`resolvedSelectedKey` 取首个匹配），且 `SettingsLayout` 的编辑态上下文无法共享。**保留 `/settings` 单入口，通过权限裁剪解决"谁能看什么"**。

Tab 顺序按"改动频率 × 危险度"重排：

| 序  | Tab        | 内容                                                | 权限域            | 现名         |
| --- | ---------- | --------------------------------------------------- | ----------------- | ------------ |
| 1   | 配置总览   | 全部组完成度 + 跳转                                 | 按可见组裁剪      | 配置总览 ✓   |
| 2   | 客服策略   | `kf`（29 项，5 段）                                 | `setting:kf`      | 微信客服     |
| 3   | AI 参数    | `llm` `embedding` `industry` `aibot`                | `setting:ai`      | AI 能力      |
| 4   | 业务规则   | `points` `lifecycle` `profile` `content` `campaign` | `setting:rules`   | 业务规则 ✓   |
| 5   | 微信生态   | `miniapp` `wepay` `wecom` `sidebar`                 | `setting:channel` | 微信生态 ✓   |
| 6   | 基础与存储 | `base` `storage`                                    | `setting:base`    | 基础与存储 ✓ |

高频/低风险在前，低频/高风险（支付密钥、OSS）在最后。

### 5.2 消除"配置双写"的表达混乱

三处语义重叠，页面必须自解释。改动都在文案层，零逻辑风险：

**① `llm` 组 vs `/llm-configs`**

现在：`llm` 组 description 写着"场景人设/欢迎语请在「AI 配置」页维护"，但没说清和 LLM 接入的关系。

改为在 Tab 顶部加一条 `Alert`：

> **本页是全局兜底模型。** 多接入/多模型请在「AI 与自动化 → LLM 接入」维护；AI 场景未关联接入时回落本页配置。

**② `wecom` 组 vs `/wecom`（应用配置）**（现状表）

|      | 平台参数·微信生态                            | 渠道与集成·企微应用                        |
| ---- | -------------------------------------------- | ------------------------------------------ |
| 存哪 | `SystemSetting`（KV）                        | `WecomConfig` 表                           |
| 用途 | **调用企微 API**（发消息/活码/JS-SDK/OAuth） | **接收企微回调**（验签，按 configId 路由） |
| 数量 | 全局一份                                     | 可多份                                     |

现在这个区别只藏在 `wecom` 组的 description 里，且描述写反了一半（"消息接收回调在「企业微信 → 应用配置」按应用维护"——对，但调 API 的凭据在平台参数这点没突出）。

改为：Tab 顶部固定一条说明块 + `/wecom` 页顶部反向链接。两页互相指路。

**③ `kf` 组 29 项 vs 「客服会话」页**

`kf` 组现在是 29 个字段混装：渠道凭据（5）+ 会话策略（6）+ 意图路由话术（8）+ 合规（3）+ 管线开关（5）。前端已分 5 段展示，但**保存是一次性的**（同组一次 save）。若某次只想改话术却误改了 Token，没有差异确认。

建议 `SettingGroupCard` 加"仅保存本段改动"能力（sections 级提交），或至少保存前 `Modal.confirm` 列出本次实际变更的字段名（30 行改动，安全收益明显）。

### 5.3 配置项与权限的对应关系（最终形态）

改完后，一个人能改什么由"他负责哪块业务"决定：

| 角色     | 可见菜单组                            | 可改配置                                      |
| -------- | ------------------------------------- | --------------------------------------------- |
| 商家老板 | 全部                                  | 全部                                          |
| 客服主管 | 客服与销售、客户、AI 与自动化（只读） | `setting:kf`                                  |
| 运营     | 客户、交易、会员、内容                | `setting:rules`                               |
| 技术/FDE | 系统设置、渠道与集成                  | `setting:base` `setting:channel` `setting:ai` |
| 销售     | 客服与销售（会话只读）、客户          | 无配置                                        |

---

## 六、实施路径

分 3 批，**每批可独立上线、独立回滚**。

### P0 — 判定链统一 + 骨架同源（约 1.5 人日）

1. `infra/shared/src/admin-nav.ts` 新建 `ADMIN_NAV`（§3.1 全表）
2. `AdminLayout.tsx` 改为 `ADMIN_NAV` 派生 + 删除组权限整组放行逻辑
3. `App.tsx` 路由由 `ADMIN_NAV` 派生 + 包 `RequirePermission`
4. `PermissionCheckboxGroup.tsx` 按 `ADMIN_NAV` 渲染两层勾选树
5. **补鉴权缺口**（§4.5，7 个文件）
6. seed：新增 6 条权限、删除 13 条僵尸权限；`scripts/rbac-migrate-nav.ts` 迁移存量角色
7. 启动期漂移自检（`ADMIN_NAV` ↔ `permissions` 双向）

**验收**：`ops_test` 角色登录后不再出现"菜单可见、点进去 403"；直接输 `/roles` URL 未授权时看到 403 页；`pnpm --filter @meiliclub/admin build` 通过；`permissions` 表无孤儿。

### P1 — 平台参数分域（约 1 人日）

1. `SettingGroupDef` 加 `domain` 字段（16 组）
2. `settings.router.ts` 改 `groups` / `saveGroup` 为动态域校验
3. `SettingsLayout` Tab 按权限裁剪；`OverviewSettingsPage` 同步裁剪
4. seed 新增 10 条 `setting:<domain>:read|update`，删除 `setting:read/update`（迁移脚本映射为"全 5 域"）
5. 文案治理（§5.2 三处说明块）
6. `SettingGroupCard` 加保存前变更确认

**验收**：客服主管账号登录 → 只见「配置总览」「客服策略」两 Tab；直接调 `settings.saveGroup({group:'wepay'})` 返回 FORBIDDEN。

### P2 — 页面合并与清理（约 1.5 人日）

1. `/copilot-analytics` 并入 `/copilot`（Tab：策略效果 / 采纳率趋势）；`/copilot-analytics` 路由重定向保留兼容
2. `/agent-tools` 并入 `/agent-profiles`（Tab：场景配置 / 工具清单）；`menu:agentprofile` 复用改为 `agentTools:read` 独立
3. `/landing-stats` 从菜单摘除（路由与权限保留，需要时手动开）
4. `getDefaultOpenKeys` 修复：现在只返回**第一个**匹配组，页面属于多个组时（如 `/kf/style`）展开态不对

**验收**：菜单叶子从 44 → 40；无死链（`ADMIN_NAV` 的每个 key 在 `App.tsx` 都有对应 `<Route>`，由启动自检保证）。

---

## 七、需要你拍板的 3 件事

| #   | 议题                  | 选项                                                                                                          | 我的倾向                                                                  |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | 「系统设置」怎么处理  | **A** 单组 + ItemGroup 分「运维 / 账号与权限」<br>**B** 拆成两个顶级组（组合计 9 个）                         | **A**：组数不增，语义够清楚；员工管理留在渠道组（它是企微通讯录来的）     |
| 2   | 权限命名收口方式      | **A** 废弃全部 `menu:*`，页面可见性 = 主资源 `:read`（+6 个新资源）<br>**B** 保留 `menu:*` 但补齐到与资源 1:1 | **A**：判定链只剩一条，DB 权限从 139 → 132 条，且"勾什么能看到什么"可推理 |
| 3   | P2 的页面合并要不要做 | **A** 全做（Copilot 报表合一、工具清单合一、落地页下线）<br>**B** 只做 P0+P1，页面保持现状                    | **A** 但可延后：P0/P1 解决 90% 痛点，P2 纯体验优化                        |

另有一项**独立于菜单重构的安全项**：§2.4 的 7 处无鉴权 procedure（尤其 `wechat-kf` 16 个和 `wecom` 消息/事件 `publicProcedure`）。这项建议无论菜单方案怎么定都立刻排进 P0——它现在是"知道 URL 就能读全部客服会话"的状态。

---

## 附录 A：权限增删清单

**新增（16 条）**

```
agentchat:read        kf:read            kf:write
system:read           copilot:read       agentTools:read
landingstats:read     material:read(已有,复用)
setting:base:read     setting:base:update
setting:channel:read  setting:channel:update
setting:ai:read       setting:ai:update
setting:kf:read       setting:kf:update
setting:rules:read    setting:rules:update
```

**删除（13 条 + 全部 menu: 前缀）**

```
menu:* (26 条，全部)          ← 含 7 条组权限 + 19 条叶子权限
landinglead:read/write
user:create/read/update/delete
wecom:create/read/update/delete
setting:create/delete
```

**净变化**：139 → 约 132 条（-26 menu +16 新增 -7 僵尸）。

## 附录 B：`ADMIN_NAV` ↔ 文件对照

| 改动文件                                                                            | 类型                          |
| ----------------------------------------------------------------------------------- | ----------------------------- |
| `infra/shared/src/admin-nav.ts`                                                     | 新建（单一来源）              |
| `infra/shared/src/settings-catalog.ts`                                              | 加 `domain` 字段 × 16         |
| `apps/admin/src/shared/layouts/AdminLayout.tsx`                                     | 重写菜单渲染（-280 行硬编码） |
| `apps/admin/src/App.tsx`                                                            | 路由派生                      |
| `apps/admin/src/modules/role/components/PermissionCheckboxGroup.tsx`                | 重写                          |
| `apps/admin/src/shared/auth/RequirePermission.tsx`                                  | 新建                          |
| `apps/admin/src/modules/settings/{components,constants}`                            | Tab 裁权 + 说明块             |
| `apps/api/src/modules/settings/trpc/settings.router.ts`                             | 动态域校验                    |
| `apps/api/src/modules/wechat-kf/trpc/wechat-kf.router.ts`                           | 16 处补权限                   |
| `apps/api/src/modules/{landing-track,dashboard,wecom,admin,role,permission}/trpc/*` | 补权限                        |
| `infra/database/prisma/seed.ts`                                                     | 权限增删                      |
| `scripts/rbac-migrate-nav.ts`                                                       | 新建（一次性迁移）            |
