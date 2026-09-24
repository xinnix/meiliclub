<h1 align="center">如故 Remo</h1>

<p align="center">
  <strong>面向电商/私域商家的 AI 销售工具 — 微信客服 AI 接待 · 企微侧边栏 Copilot · 会员积分留存 · 小程序商城</strong>
</p>

---

帮商家卖**他们自己的**商品：顾客从微信客服或扫码进入，AI 全天候自动接待；销售在企微侧边栏获得客户画像与话术建议；会员积分沉淀复购。单实例部署，每商家一套。

## 核心能力

| 能力                   | 说明                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| **微信客服 AI 接待**   | KF 会话 AI 全自动回复；高意向自动建单并发小程序卡片逼单；escalation/3 轮自动转人工（名片/活码） |
| **企微侧边栏 Copilot** | 客户画像（OneID 订单归并 + 语义标签）+ 意图/心理分析 + 3 策略话术流式生成，发送由销售逐条确认   |
| **小程序商城**         | 浏览 → 下单 → 地址管理 → JSAPI 支付 → 订单跟踪，完整闭环                                        |
| **会员积分**           | 支付得积分、积分商城礼品兑换、会员等级                                                          |
| **获客归因**           | 企微活码（渠道 state 归因 + 自动标签）、员工企微通讯录同步、landing 官网转化埋点                |
| **商家工作台**         | RBAC 权限、商品/订单/客户/员工管理、平台参数（DB 化热生效）、系统体检                           |

## 技术栈

| 端           | 技术                                         |
| ------------ | -------------------------------------------- |
| **Backend**  | NestJS + tRPC + Prisma + PostgreSQL + Redis  |
| **Admin UI** | React 18 + Refine + Ant Design + tRPC Client |
| **Miniapp**  | uni-app + Vue 3 + TypeScript                 |
| **Sidebar**  | Vite + React（企微 JS-SDK，@wecom/jssdk）    |
| **Landing**  | Next.js + Tailwind                           |
| **Monorepo** | pnpm Workspace                               |

## 目录结构

```
apps/
├── api/          # NestJS 后端（业务逻辑在 modules/*/services）
├── admin/        # Refine 商家工作台
├── miniapp/      # uni-app 小程序（商城 + 积分 + 客服入口）
├── sidebar/      # 企微侧边栏 H5（销售 Copilot）
└── landing/      # 对外官网（如故 Remo）
infra/
├── database/     # Prisma Schema + 迁移 + Seed
└── shared/       # Zod Schema + 共享类型（@wesale/shared）
docs/             # PRD、路线图、部署与配置文档
```

## 快速开始

```bash
pnpm install
cp .env.example .env          # 填写数据库等基础配置
pnpm dev                      # 启动 API + Admin + Miniapp
```

业务配置（企微/客服/支付/LLM）登录后台后在 **系统设置 → 平台参数** 维护（DB 存储，热生效）；部署验收看 **系统设置 → 系统体检**。

## 文档

| 文档                                  | 内容                          |
| ------------------------------------- | ----------------------------- |
| `docs/product/prd.md`                 | 产品定义（SSOT）              |
| `docs/ROADMAP.md`                     | 路线图与进度台账              |
| `docs/ops/deployment.md`              | 部署指南（Docker + 检查清单） |
| `docs/ops/env-configuration-guide.md` | 环境变量与配置优先级          |
| `CLAUDE.md` / `AGENTS.md`             | AI 辅助开发的工程规范         |

## 架构要点

- **SSOT**：`schema.prisma` 唯一模型真理源，`infra/shared` 唯一验证真理源，各端共享 `@wesale/shared`
- **双身份认证**：Admin（RBAC）/ 小程序 User / 企微 Member 三套 JWT 身份面完全隔离
- **数据隔离**：小程序用户只能访问自己的数据（`where: { userId }`）
- **发送红线**：侧边栏所有发送动作由销售在企微客户端内逐条确认，系统内无任何自动发送逻辑
