---
description: 同时启动后端、前端、小程序和侧边栏服务
---

启动与监控**分离**，两段各司其职：

- **启动**：Bash 后台任务（`run_in_background: true`）——进程跨轮次持续运行，不受监控到期影响
- **监控**：Monitor 只 `tail -f` 日志文件——单轮上限 30 分钟，到期自动评估并续期

> **禁止用 Monitor 的 `command` 参数启动服务**：Monitor 到期会把连它启动的进程一起杀掉。
> schema 里不存在 `persistent` 参数；`timeout_ms` 上限 1800000（30 分钟），传 3600000 会被静默截断。

## ① 启动（Bash run_in_background，持续保持）

先清理残留端口占用并准备日志目录（日志文件放 /tmp，重启自清）：

```bash
for p in 3000 5173 5180; do lsof -ti:$p | xargs kill -9 2>/dev/null || true; done
mkdir -p /tmp/meiliclub-dev && : > /tmp/meiliclub-dev/api.log /tmp/meiliclub-dev/admin.log /tmp/meiliclub-dev/miniapp.log /tmp/meiliclub-dev/sidebar.log
```

四个服务分别用 Bash 工具启动（每次调用都带 `run_in_background: true`，输出重定向到日志文件供 Monitor 盯梢）：

| 服务     | Bash command                                                              | description                                    |
| -------- | ------------------------------------------------------------------------- | ---------------------------------------------- |
| 后端 API | `cd apps/api && pnpm dev > /tmp/meiliclub-dev/api.log 2>&1`                  | 后端 API 服务（NestJS + tRPC，localhost:3000） |
| 管理后台 | `cd apps/admin && pnpm dev > /tmp/meiliclub-dev/admin.log 2>&1`              | 前端管理后台（React + Refine，localhost:5173） |
| 小程序   | `cd apps/miniapp && pnpm dev:mp-weixin > /tmp/meiliclub-dev/miniapp.log 2>&1` | 小程序开发服务（uni-app，dist/dev/mp-weixin）  |
| 侧边栏   | `cd apps/sidebar && pnpm dev > /tmp/meiliclub-dev/sidebar.log 2>&1`          | 企微侧边栏（vite，localhost:5180）             |

后台任务只在进程退出时发完成通知——**进程死亡由它兜底**，不靠 Monitor。

就绪确认（以日志为准，等 Monitor 报出对应信号）：

- 后端：`Nest application successfully started`
- 管理后台 / 侧边栏：`Local:`（侧边栏端口被占会 +1，以日志里的实际端口为准）
- 小程序：`Build complete`，然后在微信开发者工具打开 `dist/dev/mp-weixin`

## ② 监控（Monitor 只盯日志，30 分钟一轮自动续期）

对每个服务挂一条 Monitor（`timeout_ms: 1800000` 顶满单轮上限），只换日志路径和 `description`：

```typescript
Monitor({
  command:
    'tail -n 0 -F /tmp/meiliclub-dev/api.log | grep -E --line-buffered "successfully started|ready in|Local:|Build complete|ERROR|TS[0-9]{4}|Internal server error|EADDRINUSE|Cannot find module"',
  description: '后端 API 服务（NestJS + tRPC，localhost:3000）',
  timeout_ms: 1800000,
});
```

过滤串同时覆盖**就绪信号**（successfully started / ready in / Local: / Build complete）与**失败信号**（ERROR / TS错误码 / EADDRINUSE / Cannot find module）。注意 tsc 输出里 `error` 与 `TS2339` 之间隔着 ANSI 颜色码，所以匹配 `TS[0-9]{4}` 而非 `error TS`。

### 到期续期策略（默认续期）

收到 `[Monitor expired ...]` 通知后按序评估：

1. 对应后台任务已退出（收到过完成通知）、或端口已无监听 → **不续期**；意外死亡则报告退出状态 + 日志尾部
2. 服务仍在跑且本会话还需要它 → **重新 arm 同一条 Monitor**；上一轮 0 事件时先 Read 日志尾部确认健康（静默可能是卡死，不是无事）
3. 用户明确说不用盯了 → `TaskStop` 停掉监控、不再续期（服务进程不受影响）

## 服务地址

- 后端 tRPC: http://localhost:3000/trpc
- 后端 Swagger: http://localhost:3000/api/docs
- 前端管理后台: http://localhost:5173（如果端口被占用会自动切换）
- 企微侧边栏: http://localhost:5180/sidebar/（端口被占用时 vite 会自动 +1，注意核对启动日志中的实际端口）
- 小程序: 在微信开发者工具中打开 `dist/dev/mp-weixin` 目录

## 停止服务

`/tasks` 查看后台任务 ID → `TaskStop` 停止对应服务。监控到期后自然消失，无需单独停。
