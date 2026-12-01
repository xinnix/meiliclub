import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // vite.config.ts 的 process.env 不含 .env 文件内容，需显式 loadEnv 让 API_PROXY（apps/admin/.env）生效
  const env = loadEnv(mode, process.cwd(), '');
  const apiProxy = env.API_PROXY || process.env.API_PROXY || 'http://localhost:3000';

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@layouts': path.resolve(__dirname, './src/layouts'),
        '@modules': path.resolve(__dirname, './src/modules'),
        '@shared': path.resolve(__dirname, './src/shared'),
        '@config': path.resolve(__dirname, './src/config'),
        '@core': path.resolve(__dirname, './src/core'),
        '@styles': path.resolve(__dirname, './src/styles'),
      },
    },
    optimizeDeps: {
      include: ['quill'],
    },
    build: {
      commonjsOptions: {
        include: [/quill/, /node_modules/, /infra\/shared/],
      },
      rollupOptions: {
        output: {
          manualChunks: {
            quill: ['quill'],
            antd: ['antd'],
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          },
        },
      },
    },
    server: {
      proxy: {
        '/api': {
          target: apiProxy,
          changeOrigin: true,
        },
        '/trpc': {
          target: apiProxy,
          changeOrigin: true,
        },
      },
    },
  };
});
