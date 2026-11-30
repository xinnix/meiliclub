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

| 文档                     | 位置                                                                    | 用途                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **定制方案（SSOT）**     | 本仓 `docs/itemcode-mall-plan.md`                                       | 切分线、一物一码侧改造清单、商城侧设计、分期 P0–P7、拍板点 11 项                                                                                                        |
| **开发总纲（双线排期）** | 本仓 `docs/dev-master-plan.md`                                          | 顾客端与员工端两条线的统一里程碑 M0–M6、交叉依赖、方案勘误、闸门与罗丽芬配合清单、碰生产的步骤、进度台账                                                                |
| **员工端拆分方案**       | 本仓 `docs/staff-split-plan.md`                                         | 员工端怎么连两个系统（2026-11-27 选定「按数据归属拆」）：员工票、商城的员工端服务面、agent 渠道与工具、事件与任务规则、一物一码的签票、只读查询和发件箱                 |
| **开放通道契约**         | 本仓 `docs/dev/luolifen-open-mall-contract.md`                          | 美丽俱乐部 ← 一物一码（luolifen-mono `/open/mall/*`）的签名协议、接口清单、字典同步与 mono 侧实施清单；机器可读契约在 `infra/shared/src/itemcode/open-mall-contract.ts` |
| 用户端演示（十五屏）     | 如故仓 `marketing/luolifen/mall-demo/`                                  | 可交互演示：首页 / Remo AI 服务台 / 扫码验真 / 测肤 / 到店券 / 企微 / 下单 / 推荐                                                                                       |
| 汇报 PPT + 演示包        | 如故仓 `marketing/luolifen/feature-deck/`、`marketing/luolifen/演示包/` | 给罗丽芬的汇报物料（16 页 PPT、讲稿、演示入口）                                                                                                                         |
| 顾客端文字稿             | 如故仓 `marketing/luolifen/罗丽芬商城-新增能力简介.md`                  | 甲方汇报口径                                                                                                                                                            |
| 员工端原型与文稿         | `~/code/luolifen-mono/docs/product/`                                    | 「今天」页可交互原型（今天/任务/营销/资讯/工具 + 小芬对话）、员工端方案与汇报稿                                                                                         |
| 一物一码系统             | `~/code/luolifen-mono/`                                                 | `server` 后端、`admin` 后台、`staffapp` 员工端、`userapp` 待退役顾客端。新功能在 `next` 分支；`~/code/luolifen/` 下的四个旧仓库只读、负责生产                           |
| 如故功能全景             | 本仓 `docs/product/feature-overview.md`                                 | fork 基线资产盘点，仍然准确                                                                                                                                             |

## fork 约定

- **包名保持 `@meiliclub/*` 不改。** 开颜 fork 时改成 `@kaiyan/*`，之后每次从如故 cherry-pick 都要改一遍包名——这是已知教训，本仓不重蹈。
- 共性修复与 upstream（如故）**双向 cherry-pick**；本仓的定制代码**不回流如故 main**。
- 与开颜（`~/code/kaiyan`）**脱钩，互不依赖**。测肤管线与记账分账按方案 §7.1/§7.8 从开颜**移植**（移植时把 `@kaiyan/*` 换回 `@meiliclub/*`，并做一次类型检查）。

## 本地环境

- `.env` 已从如故拷贝并改写，未入库；与如故/开颜的差异：
  - 数据库：**`meiliclub`**（OrbStack postgres，与 `wesale`/`kaiyan` 同实例、互不相通）
  - API 端口：**3030**（如故 3000、开颜 3020）
  - Redis DB：**0**（如故/开颜共用 10）
- 首次建库与迁移（postgres 在 OrbStack，操作库须 `DOCKER_HOST=unix:///Users/xinnix/.orbstack/run/docker.sock`）：

  ```bash
  docker exec postgres createdb -U xinnix meiliclub
  pnpm --filter @meiliclub/database exec prisma generate
  # prisma.config.ts 的 dotenv 从 CWD（infra/database）找 .env，找不到根 .env——先手动加载
  set -a && source ../../.env && set +a
  pnpm --filter @meiliclub/database exec prisma migrate deploy
  ```

- 本机启动前先对端口：admin 的代理和小程序的开发配置默认指向 3000（如故），在本仓开发要指到 **3030**（admin 设 `API_PROXY`，小程序改 `.env.development`），否则连的是如故的库。
- 测试实例（服务器）部署物料在本仓 `deploy/test/`：compose + 手册，端口 3030（api）/ 3031（admin），全机端口表见其 README；与 luolifen staging 同一台测试机。
- 新库无数据；要灌如故演示数据用 `./scripts/seed-mock.sh`（罗丽芬世界观 seed 在本仓 `infra/database/prisma/seed-luolifen.sql`，脚本不跑它；它面向如故的表结构，套用前先核对）。

## 当前阶段

**P0 未开工，开发总纲待拍板。** 开发按两条线走，进度只记在 [开发总纲](./docs/dev-master-plan.md) §9：

- **顾客端线 A-P0 → A-P7**（定制方案 §9）：通道与安全底座（一物一码侧）→ 扫码验真领积分、下线 userapp → 测肤 → 到店券与绑定 → 企微发券与满减券 → 推荐裂变 → 记账分账 → 真实资金分账。
- **员工端线 B-P0 → B-P4**（`~/code/luolifen-mono/docs/product/员工端AI原生系统方案.md`）：地基 → 一天能用 → 顾客的任务 → 办事与督办 → 内容与资讯。代码在 `~/code/luolifen-mono` 的 `next` 分支。

**开工闸门**见总纲 §6.1。A-P0 的代码可以按定制方案 §12 的推荐值先开工；真正卡住联调的是测试环境（一物一码 staging 的部署、本仓的测试实例）和罗丽芬的沙箱凭据。其余拍板项按里程碑分批要，不必一次拿齐。
