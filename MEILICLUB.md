# MEILICLUB · 项目章程（新会话第一入口）

> **本仓库由如故 Remo 整仓 fork 而来**：`upstream = git@github.com:xinnix/weSale.git`，fork 点 `8acab63`（2026-11-27，与开颜 kaiyan 同一 fork 点）。
> ⚠️ **未改写的旧文档均为如故基线口径**：`docs/**`（除本仓新增）、`AGENTS.md`/`CLAUDE.md` 正文、各端 `PRODUCT.md` 描述的是如故 Remo 的定位与形态。它们是**可复用的基线资产**，不是本项目的定制目标。理解本项目以本文件为准。

## 一句话定位

**如故 × 罗丽芬定制：一物一码 × 品牌商城。** 用户端「罗丽芬美丽俱乐部」的打法是**一个 AI 原生的服务中心**（AI 接待、AI 测肤，把服务做在顾客开口之前）；门店端「罗丽芬经销商助手」做**轻管理**，一个点打通——新客、新收入。增长上用**用户裂变的玩法**（瑞幸思路：扫码送券领品、企微领券买爆品）加四端分账。

这是 FDE 定制线，不做通用产品——那是如故（weSale）和开颜（kaiyan）两条线的事。

## 三条原则（2026-11-27 用户拍板，新需求先过这三条）

1. **一物一码自然生长，不另起一套。** 老系统继续管码、库存流转、经销商、门店和美容师；新能力长在它上面，验真和核销仍由它说了算。
2. **重点看品牌数据，不搞全面数据。** 只盯品牌最关心的几项：谁扫了码、谁领了券、谁到了店、谁复购、钱怎么分。
3. **功能少，单点打透。** 两个端各只做几件事，每一件做到位。

## 文档地图

| 文档                 | 位置                                                                    | 用途                                                                               |
| -------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **定制方案（SSOT）** | 本仓 `docs/itemcode-mall-plan.md`                                       | 切分线、一物一码侧改造清单、商城侧设计、分期 P0–P7、拍板点 11 项                   |
| 用户端演示（十五屏） | 如故仓 `marketing/luolifen/mall-demo/`                                  | 可交互演示：首页 / Remo AI 服务台 / 扫码验真 / 测肤 / 到店券 / 企微 / 下单 / 推荐  |
| 汇报 PPT + 演示包    | 如故仓 `marketing/luolifen/feature-deck/`、`marketing/luolifen/演示包/` | 给罗丽芬的汇报物料（16 页 PPT、讲稿、演示入口）                                    |
| 顾客端文字稿         | 如故仓 `marketing/luolifen/罗丽芬商城-新增能力简介.md`                  | 甲方汇报口径                                                                       |
| 员工端原型与文稿     | `~/code/luolifen-mono/`                                                 | 「今天」页可交互原型（今天/任务/营销/资讯/工具 + 小芬对话）、员工端方案与汇报稿    |
| 一物一码后端         | `~/code/luolifen/`                                                      | Midway + Cool-Admin + MySQL；生产端绑定、流转、验真、积分（改造清单见定制方案 §6） |
| 如故功能全景         | 本仓 `docs/product/feature-overview.md`                                 | fork 基线资产盘点，仍然准确                                                        |

## fork 约定

- **包名保持 `@wesale/*` 不改。** 开颜 fork 时改成 `@kaiyan/*`，之后每次从如故 cherry-pick 都要改一遍包名——这是已知教训，本仓不重蹈。
- 共性修复与 upstream（如故）**双向 cherry-pick**；本仓的定制代码**不回流如故 main**。
- 与开颜（`~/code/kaiyan`）**脱钩，互不依赖**。测肤管线与记账分账按方案 §7.1/§7.8 从开颜**移植**（移植时把 `@kaiyan/*` 换回 `@wesale/*`，并做一次类型检查）。

## 本地环境

- `.env` 已从如故拷贝并改写，未入库；与如故/开颜的差异：
  - 数据库：**`meiliclub`**（OrbStack postgres，与 `wesale`/`kaiyan` 同实例、互不相通）
  - API 端口：**3030**（如故 3000、开颜 3020）
  - Redis DB：**0**（如故/开颜共用 10）
- 首次建库与迁移（postgres 在 OrbStack，操作库须 `DOCKER_HOST=unix:///Users/xinnix/.orbstack/run/docker.sock`）：

  ```bash
  docker exec postgres createdb -U xinnix meiliclub
  pnpm --filter @wesale/database exec prisma generate
  # prisma.config.ts 的 dotenv 从 CWD（infra/database）找 .env，找不到根 .env——先手动加载
  set -a && source ../../.env && set +a
  pnpm --filter @wesale/database exec prisma migrate deploy
  ```

- 新库无数据；要灌如故演示数据用 `./scripts/seed-mock.sh`（罗丽芬世界观 seed 见如故仓 `infra/database/prisma/seed-luolifen.sql`，当前面向如故的表结构，套用前先核对）。

## 当前阶段

**P0 未开工。** 分期（定制方案 §9）：P0 通道与安全底座（一物一码侧）→ P1 扫码验真领积分、下线 userapp → P2 测肤 → P3 到店券与绑定 → P4 企微发券与满减券 → P5 推荐裂变 → P6 记账分账 → P7 真实资金分账。

**待拍板 11 项**见定制方案 §12（分账比例、美容师企微账号、收款主体、核销入口、换绑规则、存量券处置、枢纽品牌等），拿齐即可开工 P0。
