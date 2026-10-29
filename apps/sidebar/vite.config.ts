import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// 侧边栏轻量 H5：无重型 UI 库（TTFT 预算），纯 fetch REST
/**
 * 走 frp 隧道（企微内实测）时置 1：HMR 走 wss:443，否则浏览器按混合内容拦截。
 * 纯本机 localhost:5180 调试不要开，会连不上 443。
 */
const TUNNEL = process.env.SIDEBAR_TUNNEL === '1';

export default defineConfig({
  base: '/sidebar/', // 同域托管：<domain>/sidebar/
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5180, // 避开 admin 的 5173
    host: true, // 允许 frpc 经 host.docker.internal 进来
    allowedHosts: ['wesale.classmaster.cn'], // Vite 7 对自定义域名默认 403
    // 隧道模式下 HMR 必须显式声明 wss+443，否则页面能开但永不热更新
    ...(TUNNEL ? { hmr: { protocol: 'wss' as const, clientPort: 443 } } : {}),
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
      '/images': { target: 'http://localhost:3000', changeOrigin: true },
      '/avatars': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
});
