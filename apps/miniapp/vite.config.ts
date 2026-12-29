import type { Plugin } from 'vite'
import path from 'node:path'
import process from 'node:process'
import Uni from '@uni-helper/plugin-uni'
import UniHelperComponents from '@uni-helper/vite-plugin-uni-components'
import UniHelperLayouts from '@uni-helper/vite-plugin-uni-layouts'
import UniHelperManifest from '@uni-helper/vite-plugin-uni-manifest'
import UniHelperPages from '@uni-helper/vite-plugin-uni-pages'
import UnoCSS from 'unocss/vite'
import AutoImport from 'unplugin-auto-import/vite'
import { defineConfig, loadEnv } from 'vite'
import UniPolyfill from 'vite-plugin-uni-polyfill'
import { formatBuildLog } from './scripts/build-version'
import { collectBuildVersion, writeVersionJson } from './scripts/collect-build-version'

const miniappRoot = process.cwd()
const buildVersion = collectBuildVersion(miniappRoot)

/** 构建结束时写入 version.json 并打印本次构建版本 */
function buildVersionPlugin(): Plugin {
  let outDir = ''
  let isBuild = false
  let emitted = false

  return {
    name: 'meiliclub-build-version',
    configResolved(config) {
      isBuild = config.command === 'build'
      const platform = process.env.UNI_PLATFORM
      outDir = platform
        ? path.resolve(miniappRoot, 'dist/build', platform)
        : path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      if (!isBuild || emitted) return
      emitted = true
      writeVersionJson(outDir, buildVersion)
      console.log(formatBuildLog(buildVersion))
    },
  }
}

// https://vitejs.dev/config/
// NOTE: 显式标注返回类型会暴露 vite 7 / vite 5 双版本类型冲突（依赖对齐问题，Phase 1 处理）
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())

  if (mode === 'production' && !env.VITE_API_BASE_URL) {
    console.warn(
      '[vite] 生产构建未设置 VITE_API_BASE_URL，小程序将回落请求 http://localhost:3000/api。请在 apps/miniapp/.env.production 配置公网 API 地址',
    )
  }

  return {
    build: {
      // 生产构建显式压缩 JS（Vite esbuild minify 默认开启，此处显式声明避免被上层默认值改动）
      minify: mode === 'production' ? 'esbuild' : false,
    },
    esbuild:
      mode === 'production'
        ? {
            // 生产产物去掉 console.log / debugger，保留 console.warn/error，开发构建不处理
            pure: ['console.log'],
            drop: ['debugger'],
          }
        : undefined,
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(env.VITE_API_BASE_URL),
      '__APP_VERSION__': JSON.stringify(buildVersion),
    },
    resolve: {
      // pnpm 布局下必须跟随真实路径解析依赖（preserveSymlinks=true 会导致 H5
      // optimizeDeps 扫描 @vueuse/core 等链条断链报 "Could not resolve"）
      preserveSymlinks: false,
    },
    plugins: [
      // https://uni-helper.js.org/vite-plugin-uni-manifest
      UniHelperManifest(),
      // https://uni-helper.js.org/vite-plugin-uni-pages
      UniHelperPages({
        dts: 'src/uni-pages.d.ts',
      }),
      // https://uni-helper.js.org/vite-plugin-uni-layouts
      UniHelperLayouts(),
      // https://uni-helper.js.org/vite-plugin-uni-components
      UniHelperComponents({
        dts: 'src/components.d.ts',
        directoryAsNamespace: true,
      }),
      // https://uni-helper.js.org/plugin-uni
      Uni(),
      UniPolyfill(),
      // https://github.com/antfu/unplugin-auto-import
      // NOTE: 不要加 '@vueuse/core' 预设——源码未用该库，但 uni 的 H5 预构建
      // 解析不了 pnpm symlink 链上的 @vueuse/shared（报 "Could not resolve"）；
      // 真要用时显式 import，或把 @vueuse/shared 提为直接依赖
      AutoImport({
        imports: ['vue', 'uni-app'],
        dts: 'src/auto-imports.d.ts',
        dirs: ['src/composables', 'src/stores', 'src/utils'],
        vueTemplate: true,
      }),
      // https://github.com/antfu/unocss
      // see unocss.config.ts for config
      UnoCSS(),
      buildVersionPlugin(),
    ],
  }
})
