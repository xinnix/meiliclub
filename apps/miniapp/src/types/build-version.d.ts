/** 构建期由 vite.config.ts define 注入的版本信息（结构见 build/version.ts 的 BuildVersionInfo） */
declare const __APP_VERSION__: {
  version: string
  sha: string
  builtAt: string
  dirty: boolean
}
