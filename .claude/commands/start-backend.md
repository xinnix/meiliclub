---
description: 启动后端 API 服务（NestJS + tRPC）
---

启动与监控**分离**：Bash 后台任务持久启动进程，Monitor 只盯日志（30 分钟一轮自动续期）。

> **禁止用 Monitor 的 `command` 参数启动服务**：Monitor 到期会把连它启动的进程一起杀掉。

## ① 启动（Bash run_in_background，持续保持）

```bash
lsof -ti:3000 | xargs kill -9 2>/dev/null || true
mkdir -p /tmp/meiliclub-dev && : > /tmp/meiliclub-dev/api.log
```

```typescript
// Bash 工具，run_in_background: true
Bash({
  command: 'cd apps/api && pnpm dev > /tmp/meiliclub-dev/api.log 2>&1',
  run_in_background: true,
  description: '后端 API 服务（NestJS + tRPC，localhost:3000）',
});
```

进程退出时后台任务自带完成通知兜底。

## ② 监控（Monitor 只盯日志，30 分钟一轮自动续期）

```typescript
Monitor({
  command:
    'tail -n 0 -F /tmp/meiliclub-dev/api.log | grep -E --line-buffered "successfully started|ERROR|TS[0-9]{4}|EADDRINUSE|Cannot find module"',
  description: '后端 API 服务（NestJS + tRPC，localhost:3000）',
  timeout_ms: 1800000,
});
```

`tsc` 输出的 `error` 与错误码之间隔着 ANSI 颜色码，匹配 `TS[0-9]{4}` 而非 `error TS`。

**到期续期**：收到 `[Monitor expired]` 通知后评估——服务已退出/端口无监听 → 不续期并报告；仍在跑且需要 → 重新 arm 同一条；用户说不用盯 → TaskStop 即可（进程不受影响）。默认续期。

服务地址：

- tRPC: http://localhost:3000/trpc
- Swagger 文档: http://localhost:3000/api/docs
- REST API: http://localhost:3000/api

停止服务：`/tasks` 查看后台任务 ID → `TaskStop` 停止服务。
