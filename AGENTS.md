# AGENTS.md - 美丽俱乐部（Meiliclub）Monorepo 开发指南

> ⚠️ **本仓是「如故 × 罗丽芬定制仓」（一物一码 × 品牌商城），项目入口见 [`MEILICLUB.md`](./MEILICLUB.md)。**
> 下文与 `docs/**` 未改写的部分均为**如故基线口径**——可复用的资产，不是本项目的定制目标。

## 🎯 产品定位

**美丽俱乐部（Meiliclub）**：罗丽芬「一物一码 × 品牌商城」定制线。基线能力承接自如故（weSale）——微信客服 AI 全自动接待 + 企微侧边栏销售 Copilot + 会员积分留存 + 小程序商城；定制目标与进度以 [`MEILICLUB.md`](./MEILICLUB.md) 为准。

### 核心能力

- ✅ 微信客服（KF）AI 自动接待，含逼单建单与转人工（F2）
- ✅ 企微侧边栏 Copilot：客户画像 + 3 策略话术生成 + 产品卡片发送
- ✅ 小程序商城：浏览 → 下单 → JSAPI 支付闭环
- ✅ 会员积分：积分商城（礼品兑换）、会员等级
- ✅ 完整 RBAC 权限系统（Admin 端）+ 双用户认证体系（Admin + User）
- ✅ 员工管理（企微通讯录同步 + 活码获客归因）

### 角色分工

- 产品/路线图：`docs/ROADMAP.md`（进度台账）+ `docs/product/prd.md`（PRD SSOT）
- 工程规范：本文件 + `CLAUDE.md`（含编码行为准则与 Schema 变更流程）

---

## 🛠 技术栈

| 端           | 技术栈                                       |
| ------------ | -------------------------------------------- |
| **Backend**  | NestJS + tRPC + Prisma + PostgreSQL          |
| **Admin UI** | React 18 + Refine + Ant Design + tRPC Client |
| **Miniapp**  | uni-app + Vue 3 + TypeScript                 |
| **Monorepo** | pnpm Workspace + Turborepo                   |

---

## 🏗 Monorepo 规范

### 依赖规则

- `apps/*` 引用 `infra/*` 必须使用 `workspace:*` 协议
- `infra/` 包严禁引用 `apps/` 内容
- 通用工具优先在根目录或 `infra/shared` 统一管理

### 目录职责

```
apps/
├── api/          # NestJS 后端，业务逻辑在 *.service.ts
├── admin/        # Refine 前端，tRPC 强类型调用
└── miniapp/      # uni-app 小程序，RESTful API
infra/
├── database/     # Prisma Schema + Client
└── shared/       # Zod Schema + 类型定义
```

---

## 💻 快速命令

### 基础操作

```bash
pnpm install                    # 安装依赖
pnpm dev                        # 启动全部服务（API + Admin + Miniapp）
pnpm build                      # 构建全部项目
```

### 单独启动

```bash
pnpm --filter @meiliclub/api dev       # 后端
pnpm --filter @meiliclub/admin dev     # Admin 前端
pnpm --filter @meiliclub/miniapp dev   # 小程序 H5
pnpm --filter @meiliclub/miniapp dev:mp-weixin  # 微信小程序
```

### 数据库操作

```bash
pnpm --filter @meiliclub/database prisma generate   # 生成 Client
pnpm --filter @meiliclub/database prisma migrate dev # 运行迁移
pnpm --filter @meiliclub/database prisma db seed     # 执行 Seed（推荐使用 /seed-data）
```

**⚠️ 重要：Prisma Seed 问题解决方案**

由于 Prisma 7.x 和某些 adapter 配置存在兼容性问题，**推荐使用 SQL 脚本直接创建假数据**：

1. 使用 `/seed-data` command 或根目录脚本一键填充（推荐）：

   ```bash
   ./scripts/seed-mock.sh   # 幂等，可反复执行；同时同步 mock 图片到 API 静态目录
   ```

2. 或手动按序执行四份 SQL（外键依赖顺序，详见 `/seed-data` skill）：

   ```bash
   for f in seed-base seed-kf seed-mall seed-copilot; do
     docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
       < infra/database/prisma/$f.sql
   done
   ```

**Seed 脚本位置**（mock 人设：皮肤精老刘护肤 IP）：

- `infra/database/prisma/seed-base.sql` - 管理端（Admin、Role、Permission）
- `infra/database/prisma/seed-kf.sql` - 微信客服链路（访客/会话/消息）
- `infra/database/prisma/seed-mall.sql` - 商城（商品/礼品/用户/订单/积分）
- `infra/database/prisma/seed-copilot.sql` - Copilot 层（知识库/复购任务/话术快照）
- `infra/database/prisma/mock-assets/` - mock 图片源（uploads/ 被 gitignore，由脚本同步）

**测试账号：**

- 管理端：superadmin@example.com / password123
- 小程序：user@example.com / password123

````

---

## ✍️ 核心规范

### 1. 编码风格

**后端 CRUD 模式：**
```typescript
// 必须继承 BaseService
export class ProductService extends BaseService<Product> {
  constructor(prisma: PrismaService) {
    super(prisma, "product");
  }
}
````

**命名规范：**

- 文件：`feature-name.service.ts`（小写横杠）
- TS 变量：`camelCase`
- 数据库字段：`snake_case`
- tRPC 路由：与 Prisma 模型名对齐

**SSOT 原则：**

- `schema.prisma` 是唯一的模型真理源
- `infra/shared` 是唯一的验证真理源
- 所有端共享 `@meiliclub/shared` 类型

### 2. 双用户认证体系

**Admin 用户（管理后台）：**

- 表：`admins`
- 权限：RBAC 角色-权限系统
- Token：`{ sub, email, type: 'admin' }`

**User 用户（小程序）：**

- 表：`users`
- 登录：微信登录 / 邮箱注册
- Token：`{ sub, email, type: 'user' }`

**关键约束：**

- ⚠️ JWT Strategy 自动识别用户类型
- ⚠️ 小程序用户无权访问管理端路由
- ⚠️ Token 必须包含 `type` 字段

### 3. 数据隔离原则

- Admin 用户可访问所有数据
- User 用户只能访问自己的数据（`where: { userId: user.id }`）
- 创建时自动注入当前用户 ID

### 4. 小程序规范

- 统一使用 `src/utils/http.ts` HTTP 客户端
- API 端点在 `src/config/api.ts` 统一管理
- 每个模块独立 API 文件 `src/api/*.ts`
- 详细规范见：`apps/miniapp/CLAUDE.md`

---

## 📝 工作流程

### 开发前必读

1. 阅读 `docs/product/prd.md`（SSOT）了解产品定义
2. 对照 `docs/ROADMAP.md` 确认当前阶段
3. 使用 `/genModule <name>` 生成模块骨架

### 开发后必做

1. 更新 `docs/ROADMAP.md` 进度台账
2. 浏览器/页面验证用 ego-browser（ego-lite）的独立 Chromium 实例，不连接/占用用户正在使用的浏览器；验证截图统一放 `screenshots/`（已 gitignore，不入库）

---

## 🤖 Agent Skills

### 模块生成

- `/genModule <name>` - 生成完整 CRUD 模块（Schema → Service → Router → UI）

### 开发辅助

- `/sync` - 同步工作区
- `/db-migrate` - 数据库迁移
- `/build-all` - 构建全部
- `/start-all` - 启动全部服务
- `/start-mini` - 启动小程序

### 代码质量

- `/simplify` - 简化代码，提升复用性
- `/type-check` - TypeScript 类型检查

---

## 📚 参考文档

- **产品定义（SSOT）**：`docs/product/prd.md`（修订过程见 `docs/archive/prd-copilot.md`）
- **路线图与进度台账**：`docs/ROADMAP.md`
- **演示蓝本**：`docs/archive/demo-blueprint.md`（已归档）
- **任务池**：`docs/product/backlog.md`
- **系统设计规范**：`docs/dev/system-spec.md`
- **部署**：`docs/ops/deployment.md`；**环境变量**：`docs/ops/env-configuration-guide.md`
