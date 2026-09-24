# 文档目录

> 路线图与进度台账：[`ROADMAP.md`](./ROADMAP.md)（最常更新，放根级）。
> 产品定义 SSOT：[`product/prd.md`](./product/prd.md)。

## product/ — 产品定义

| 文件                                               | 说明                                                     |
| -------------------------------------------------- | -------------------------------------------------------- |
| [`prd.md`](./product/prd.md)                       | **PRD v2.1（SSOT）**——范围、决策记录、功能定义、愿景对齐 |
| [`demo-blueprint.md`](./product/demo-blueprint.md) | 演示蓝本——端到端增长闭环的演示链路对齐（2026-09-13）     |
| [`vision.md`](./product/vision.md)                 | 产品愿景                                                 |
| [`mvp.md`](./product/mvp.md)                       | **MVP 落地剧本**——五步骤闭环、B 端上线指南、北极星指标   |

## ops/ — 部署运维

| 文件                                                             | 说明                                   |
| ---------------------------------------------------------------- | -------------------------------------- |
| [`deployment.md`](./ops/deployment.md)                           | 部署指南（Docker、迁移策略、检查清单） |
| [`env-configuration-guide.md`](./ops/env-configuration-guide.md) | 环境变量与配置优先级（平台参数 > env） |
| [`oss-upload-guide.md`](./ops/oss-upload-guide.md)               | OSS 直传上传架构                       |

## dev/ — 开发参考

| 文件                                           | 说明                      |
| ---------------------------------------------- | ------------------------- |
| [`error-handling.md`](./dev/error-handling.md) | 错误处理架构（tRPC/REST） |

## archive/ — 过期存档（不再维护，仅留历史）

| 文件                                                         | 说明                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------ |
| [`prd-copilot.md`](./archive/prd-copilot.md)                 | PRD v1.0 原文 + R1-R6 修订过程记录（已被 prd.md v2.0 取代）  |
| [`implementation-plan.md`](./archive/implementation-plan.md) | 转型前「全自动销售」定位的实施计划 v5.1（已被 ROADMAP 取代） |

## 约定

- 新文档先判断归属：产品定义进 `product/`、部署运维进 `ops/`、开发规范进 `dev/`
- 过期文档**不删除**，移入 `archive/` 并在文首标注取代关系
- 跨文档引用一律使用仓库根路径式（如 `docs/product/prd.md`）
