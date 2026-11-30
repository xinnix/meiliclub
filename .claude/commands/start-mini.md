---
description: 启动小程序开发服务（uni-app）
---

启动与监控**分离**：Bash 后台任务持久启动进程，Monitor 只盯日志（30 分钟一轮自动续期）。

> **禁止用 Monitor 的 `command` 参数启动服务**：Monitor 到期会把连它启动的进程一起杀掉。

## ① 启动（Bash run_in_background，持续保持）

```bash
mkdir -p /tmp/meiliclub-dev && : > /tmp/meiliclub-dev/miniapp.log
```

```typescript
// Bash 工具，run_in_background: true
Bash({
  command: 'cd apps/miniapp && pnpm dev:mp-weixin > /tmp/meiliclub-dev/miniapp.log 2>&1',
  run_in_background: true,
  description: '小程序开发服务（uni-app，dist/dev/mp-weixin）',
});
```

进程退出时后台任务自带完成通知兜底。

## ② 监控（Monitor 只盯日志，30 分钟一轮自动续期）

```typescript
Monitor({
  command:
    'tail -n 0 -F /tmp/meiliclub-dev/miniapp.log | grep -E --line-buffered "Build complete|DONE|ERROR|error|EADDRINUSE|Cannot find module"',
  description: '小程序开发服务（uni-app，dist/dev/mp-weixin）',
  timeout_ms: 1800000,
});
```

**到期续期**：收到 `[Monitor expired]` 通知后评估——服务已退出 → 不续期并报告；仍在跑且需要 → 重新 arm 同一条；用户说不用盯 → TaskStop 即可（进程不受影响）。默认续期。

服务说明：

- 微信小程序: 在微信开发者工具中打开 `dist/dev/mp-weixin` 目录（以日志里 `Build complete` 为就绪信号）
- 实时编译：文件修改后自动重新编译

停止服务：`/tasks` 查看后台任务 ID → `TaskStop` 停止服务。
