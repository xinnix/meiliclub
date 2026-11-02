---
description: 启动企微侧边栏（React + vite）
---

启动企微侧边栏开发服务器，使用 Monitor 工具实时监控日志。

启动命令：

```typescript
Monitor({
  command: 'cd apps/sidebar && pnpm dev',
  description: '企微侧边栏监控（vite）',
  persistent: true,
  timeout_ms: 3600000,
});
```

服务地址：

- 企微侧边栏: http://localhost:5180/sidebar/（端口被占用时 vite 会自动 +1，注意核对启动日志中的实际端口）

停止服务：
使用 `/tasks` 命令查看运行中的任务 ID，然后使用 TaskStop 工具停止服务。
