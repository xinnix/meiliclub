/**
 * 小程序构建期版本号纯函数模块（零 Node 依赖，可被 vite.config.ts / 业务代码 / vitest 直接复用）。
 *
 * 版本规则：
 * - 有 git：`1.0.<N>`，N = `git rev-list --count HEAD -- apps/miniapp`；该目录有未提交改动时追加 `-dev`
 * - 无 git 环境兜底：`1.0.0-<YYYYMMDDHHmm>`
 * - 构建时间统一按 Asia/Shanghai 输出 `YYYY-MM-DD HH:mm`
 */

export interface BuildVersionInfo {
  /** 形如 1.0.141 / 1.0.141-dev / 1.0.0-202612291620 */
  version: string
  /** 短 commit sha；无 git 环境为空字符串 */
  sha: string
  /** 本地构建时间 YYYY-MM-DD HH:mm（Asia/Shanghai） */
  builtAt: string
  /** 构建时 apps/miniapp 目录是否存在未提交改动 */
  dirty: boolean
}

export interface BuildVersionInput {
  /** `git rev-list --count HEAD -- apps/miniapp` 的结果；不可用时为 null */
  commitCount: number | null
  /** `git rev-parse --short HEAD` 的结果；不可用时为 null */
  sha: string | null
  dirty: boolean
  now: Date
  timeZone?: string
}

const DEFAULT_TIME_ZONE = 'Asia/Shanghai'

/** 本地时间格式化为 Asia/Shanghai 的 `YYYY-MM-DD HH:mm` */
export function formatBuiltAt(now: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)

  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? ''

  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

/** 由 git 采集结果 + 构建时刻计算版本信息（纯函数，便于单测） */
export function computeBuildVersion(input: BuildVersionInput): BuildVersionInfo {
  const builtAt = formatBuiltAt(input.now, input.timeZone)
  const sha = input.sha?.trim() ?? ''
  const hasGit = sha !== '' && input.commitCount !== null && input.commitCount >= 0

  if (!hasGit) {
    // 无 git 环境兜底：1.0.0-<YYYYMMDDHHmm>
    const stamp = builtAt.replace(/[-: ]/g, '')
    return { version: `1.0.0-${stamp}`, sha: '', builtAt, dirty: false }
  }

  const base = `1.0.${input.commitCount}`
  return {
    version: input.dirty ? `${base}-dev` : base,
    sha,
    builtAt,
    dirty: input.dirty,
  }
}

/** 展示态版本号：dirty 时补 `-dev` 后缀（幂等，已带后缀不重复追加） */
function displayVersion(info: Pick<BuildVersionInfo, 'version' | 'dirty'>): string {
  if (info.dirty && !info.version.endsWith('-dev')) {
    return `${info.version}-dev`
  }
  return info.version
}

/** 版本号短行：`v1.0.141 · 12-29 16:20 · da21b4ec` */
export function formatVersionLine(info: BuildVersionInfo): string {
  const parts = [`v${displayVersion(info)}`]

  if (info.builtAt) {
    // 2026-12-29 16:20 → 12-29 16:20
    const matched = info.builtAt.match(/^\d{4}-(\d{2}-\d{2} \d{2}:\d{2})$/)
    parts.push(matched?.[1] ?? info.builtAt)
  }
  if (info.sha) {
    parts.push(info.sha)
  }
  return parts.join(' · ')
}

/** 版本详情弹窗多行文案 */
export function formatVersionDetail(info: BuildVersionInfo): string {
  const lines = [
    `版本号：v${displayVersion(info)}`,
    `构建时间：${info.builtAt || '—'}`,
    `Git 提交：${info.sha || '—'}`,
  ]
  if (info.dirty) {
    lines.push('含未提交改动（本地开发构建）')
  }
  return lines.join('\n')
}

/** 终端打印的构建版本日志 */
export function formatBuildLog(info: BuildVersionInfo): string {
  return `[build-version] 本次构建版本：v${displayVersion(info)} (sha ${info.sha || '-'}, ${info.builtAt || '-'})`
}
