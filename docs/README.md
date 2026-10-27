# 文档目录

> 路线图与进度台账：[`ROADMAP.md`](./ROADMAP.md)（最常更新，放根级）。
> 产品定义 SSOT：[`product/prd.md`](./product/prd.md)。

## 文档体系与配合规则（2026-09-24）

> **可移植版**：本体系的完整方法论（目录模板、职责粒度、配合规则、派生方法、反模式清单、新项目实施清单）见 [`doc-framework.md`](./doc-framework.md)，可直接复制到其他项目复刻。

信息流**单向向下，台账回流**：

```
vision.md（方向/红线 —— 低频，凌驾一切，只被引用）
   ↓ 约束
prd.md（功能规格/验收/决策记录 —— 中频，每阶段修订）
   ↓ 具体化
mvp.md / <行业>-mvp.md（运行剧本 —— 每行业一份）
system-spec.md（工程设计规范）
backlog.md（已确认任务池）
   ↓ 排期执行
ROADMAP.md（阶段状态台账）
   ↑ 回流：功能完成回写状态；事实变化回写 PRD
```

四条规则：

1. **引用只向下**：vision 不引用下三层细节；backlog/ROADMAP 引用 PRD 编号（如「F7」）而不复述内容。
2. **一个事实一处定义**：红线在 vision（§1）、指标定义在 PRD（§1.5）、功能规格在 PRD（F 编号）、状态在 ROADMAP、待办在 backlog——发现重复口径立即收敛为一处+引用。
3. **变更触发矩阵**：新想法 → 过 vision 红线（§1）与六元组（§23）→ 进 backlog → 排期才进 ROADMAP → 设计时进 PRD；功能完成 → 回写 ROADMAP + 刷新 PRD 事实；方向调整 → 只改 vision 并检查下三层联动。
4. **过期即归档**：被取代的文档移 `archive/` 并在文首标注取代关系。

拆分触发条件（预登记，命中再动）：PRD 决策记录超 15 条或混入架构类决策 → 拆 `docs/decisions.md`；backlog 单行业任务膨胀 → 按行业分节。

## product/ — 产品定义

| 文档                                 | 说明                                                                 |
| ------------------------------------ | -------------------------------------------------------------------- |
| [`vision.md`](./product/vision.md)   | **方向层蓝图**——AI 原生私域终态、防走偏红线、领域可配置（§25）       |
| [`prd.md`](./product/prd.md)         | **PRD v2.1（SSOT）**——范围、决策记录（D1-D11）、功能定义、愿景对齐   |
| [`mvp.md`](./product/mvp.md)         | MVP 落地剧本（美妆行业包示例）——五步骤闭环、B 端上线指南、北极星指标 |
| [`backlog.md`](./product/backlog.md) | 已确认待做任务池——MVP 缺口包、Phase 3 扩展                           |

## ops/ — 部署运维

| 文件                                                             | 说明                                   |
| ---------------------------------------------------------------- | -------------------------------------- |
| [`deployment.md`](./ops/deployment.md)                           | 部署指南（Docker、迁移策略、检查清单） |
| [`env-configuration-guide.md`](./ops/env-configuration-guide.md) | 环境变量与配置优先级（平台参数 > env） |
| [`oss-upload-guide.md`](./ops/oss-upload-guide.md)               | OSS 直传上传架构                       |

## dev/ — 开发参考

| 文件                                                             | 说明                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| [`error-handling.md`](./dev/error-handling.md)                   | 错误处理架构（tRPC/REST）                                       |
| [`system-spec.md`](./dev/system-spec.md)                         | 系统设计规范（数据模型/事件字典/技术集成）                      |
| [`kf-reception-flow.md`](./dev/kf-reception-flow.md)             | KF 接待全链路（含转人工选人流水线）                             |
| [`advisor-assignment-plan.md`](./dev/advisor-assignment-plan.md) | 专属顾问分配 + 「联系我」插件方案（负载均衡/粘性换人/双模投递） |
| [`koc-nurture-plan.md`](./dev/koc-nurture-plan.md)               | KOC 培育方案（验证定稿未排期）                                  |

## archive/ — 过期存档（不再维护，仅留历史）

| 文件                                                         | 说明                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| [`prd-copilot.md`](./archive/prd-copilot.md)                 | PRD v1.0 原文 + R1-R6 修订过程记录（已被 prd.md v2.0 取代）  |
| [`implementation-plan.md`](./archive/implementation-plan.md) | 转型前「全自动销售」定位的实施计划 v5.1（已被 ROADMAP 取代） |
| [`demo-blueprint.md`](./archive/demo-blueprint.md)           | 演示蓝本（2026-09-13 时点版；下次演示前更新或重写）          |

## 约定

- 新文档先判断归属：产品定义进 `product/`、部署运维进 `ops/`、开发规范进 `dev/`
- 过期文档**不删除**，移入 `archive/` 并在文首标注取代关系
- 跨文档引用一律使用仓库根路径式（如 `docs/product/prd.md`）
