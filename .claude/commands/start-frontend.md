---
description: 启动前端管理后台（React + Refine）
---

启动与监控**分离**：Bash 后台任务持久启动进程，Monitor 只盯日志（30 分钟一轮自动续期）。

> **禁止用 Monitor 的 `command` 参数启动服务**：Monitor 到期会把连它启动的进程一起杀掉。

## ① 启动（Bash run_in_background，持续保持）

```bash
lsof -ti:5173 | xargs kill -9 2>/dev/null || true
mkdir -p /tmp/meiliclub-dev && : > /tmp/meiliclub-dev/admin.log
```

```typescript
// Bash 工具，run_in_background: true
Bash({
  command: 'cd apps/admin && pnpm dev > /tmp/meiliclub-dev/admin.log 2>&1',
  run_in_background: true,
  description: '前端管理后台（React + Refine，localhost:5173）',
});
```

进程退出时后台任务自带完成通知兜底。

## ② 监控（Monitor 只盯日志，30 分钟一轮自动续期）

```typescript
Monitor({
  command:
    'tail -n 0 -F /tmp/meiliclub-dev/admin.log | grep -E --line-buffered "ready in|Local:|ERROR|Internal server error|EADDRINUSE|Cannot find module"',
  description: '前端管理后台（React + Refine，localhost:5173）',
  timeout_ms: 1800000,
});
```

**到期续期**：收到 `[Monitor expired]` 通知后评估——服务已退出/端口无监听 → 不续期并报告；仍在跑且需要 → 重新 arm 同一条；用户说不用盯 → TaskStop 即可（进程不受影响）。默认续期。

服务地址：

- 管理后台: http://localhost:5173（如果端口被占用会自动切换）

停止服务：`/tasks` 查看后台任务 ID → `TaskStop` 停止服务。
