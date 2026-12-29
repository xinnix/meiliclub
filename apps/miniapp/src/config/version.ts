import type { BuildVersionInfo } from '../../scripts/build-version'
import { formatVersionDetail, formatVersionLine } from '../../scripts/build-version'

export type AppVersionInfo = BuildVersionInfo

/** dev / 单测等未经构建注入时的占位版本 */
const FALLBACK_VERSION: AppVersionInfo = {
  version: 'dev',
  sha: '',
  builtAt: '',
  dirty: false,
}

/**
 * 当前构建版本信息。
 * 构建期由 vite.config.ts 的 define 注入 `__APP_VERSION__`，未定义时回落占位值。
 */
export const APP_VERSION: AppVersionInfo =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : FALLBACK_VERSION

export { formatVersionDetail, formatVersionLine }
