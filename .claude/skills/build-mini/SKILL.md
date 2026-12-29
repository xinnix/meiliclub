---
name: build-mini
description: Build the WeChat mini-program (mp-weixin) production bundle. Use when user wants to build the miniapp, release the mini-program, or verify miniapp production build.
allowed-tools:
  - Bash(pnpm -C :*)
  - Bash(ls :*)
---

# Build Mini-Program

## Overview

构建微信小程序生产包（mp-weixin），产物供微信开发者工具打开、预览和上传。

## Instructions

从项目根目录按顺序执行：

```bash
# 1. 先构建 shared（miniapp 声明依赖 @meiliclub/shared，exports 指向 dist）
pnpm -C infra/shared build

# 2. 构建微信小程序
pnpm -C apps/miniapp build:mp-weixin
```

## Output

产物目录：`apps/miniapp/dist/build/mp-weixin/`

验证产物完整（应包含以下关键文件）：

```bash
ls apps/miniapp/dist/build/mp-weixin/
# 预期看到 app.js / app.json / app.wxss 及各页面目录
```

## 后续步骤

- 用微信开发者工具打开 `apps/miniapp/dist/build/mp-weixin/` 目录进行预览、真机调试或上传
- 上传前确认版本号和项目备注

## Notes

- 生产 env 读取 `apps/miniapp/.env.production`（`VITE_API_BASE_URL=https://meiliclub.classmaster.cn/api`），不要用 `pnpm -C apps/miniapp build`（那是 H5 构建）
- AppID 来自 `apps/miniapp/src/manifest.json` 的 `mp-weixin.appid`，须与后端平台参数页的 WX_APPID 一致
- 构建前不要运行 miniapp dev server，避免产物目录冲突
- 仅需本地 H5 调试时用 `pnpm -C apps/miniapp dev`（产物在 `dist/build/h5/`）
