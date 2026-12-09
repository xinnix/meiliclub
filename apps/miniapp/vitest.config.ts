import path from 'node:path'
import { defineConfig } from 'vitest/config'

// miniapp 单测只覆盖纯逻辑（composables/utils），不挂载 SFC —— node 环境、零 UI 依赖
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
