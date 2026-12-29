import { describe, expect, it } from 'vitest'
import {
  computeBuildVersion,
  formatBuildLog,
  formatBuiltAt,
  formatVersionDetail,
  formatVersionLine,
} from '../../scripts/build-version'
import { APP_VERSION } from './version'

/** 固定时刻（UTC 08:20 = Asia/Shanghai 16:20），避免依赖真实时钟跨天失败 */
const FIXED_NOW = new Date('2026-12-29T08:20:00Z')

describe('构建期版本号生成（纯函数）', () => {
  it('有 git 且工作区干净：1.0.<N>，无 -dev 后缀', () => {
    const info = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: false,
      now: FIXED_NOW,
    })
    expect(info).toEqual({
      version: '1.0.141',
      sha: 'da21b4ec',
      builtAt: '2026-12-29 16:20',
      dirty: false,
    })
  })

  it('dirty 时版本号追加 -dev 后缀并保留 dirty 标记', () => {
    const info = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: true,
      now: FIXED_NOW,
    })
    expect(info.version).toBe('1.0.141-dev')
    expect(info.dirty).toBe(true)
  })

  it('无 git 环境兜底：1.0.0-<YYYYMMDDHHmm>，sha 为空', () => {
    const info = computeBuildVersion({
      commitCount: null,
      sha: null,
      dirty: false,
      now: FIXED_NOW,
    })
    expect(info).toEqual({
      version: '1.0.0-202612291620',
      sha: '',
      builtAt: '2026-12-29 16:20',
      dirty: false,
    })
  })

  it('构建时间按 Asia/Shanghai 输出 YYYY-MM-DD HH:mm（跨日边界）', () => {
    // UTC 2026-12-29 16:05 → 上海 2026-12-30 00:05
    expect(formatBuiltAt(new Date('2026-12-29T16:05:00Z'))).toBe('2026-12-30 00:05')
  })
})

describe('版本号格式化', () => {
  it('显示行：v1.0.141 · 12-29 16:20 · da21b4ec', () => {
    const info = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: false,
      now: FIXED_NOW,
    })
    expect(formatVersionLine(info)).toBe('v1.0.141 · 12-29 16:20 · da21b4ec')
  })

  it('dirty 显示行带 -dev 后缀（幂等不重复追加）', () => {
    const info = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: true,
      now: FIXED_NOW,
    })
    expect(formatVersionLine(info)).toBe('v1.0.141-dev · 12-29 16:20 · da21b4ec')
    expect(
      formatVersionLine({
        version: '1.0.141-dev',
        sha: 'da21b4ec',
        builtAt: '2026-12-29 16:20',
        dirty: true,
      }),
    ).toBe('v1.0.141-dev · 12-29 16:20 · da21b4ec')
  })

  it('无 git 兜底时显示行省略空 sha，detail 空值显示 —', () => {
    const info = computeBuildVersion({
      commitCount: null,
      sha: null,
      dirty: false,
      now: FIXED_NOW,
    })
    expect(formatVersionLine(info)).toBe('v1.0.0-202612291620 · 12-29 16:20')
    expect(formatVersionDetail(info)).toBe(
      '版本号：v1.0.0-202612291620\n构建时间：2026-12-29 16:20\nGit 提交：—',
    )
  })

  it('详情包含版本号 / 构建时间 / Git 提交 / dirty 提示', () => {
    const clean = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: false,
      now: FIXED_NOW,
    })
    expect(formatVersionDetail(clean)).toBe(
      '版本号：v1.0.141\n构建时间：2026-12-29 16:20\nGit 提交：da21b4ec',
    )

    const dirty = { ...clean, version: '1.0.141-dev', dirty: true }
    expect(formatVersionDetail(dirty)).toBe(
      '版本号：v1.0.141-dev\n构建时间：2026-12-29 16:20\nGit 提交：da21b4ec\n含未提交改动（本地开发构建）',
    )
  })

  it('终端日志格式', () => {
    const info = computeBuildVersion({
      commitCount: 141,
      sha: 'da21b4ec',
      dirty: false,
      now: FIXED_NOW,
    })
    expect(formatBuildLog(info)).toBe(
      '[build-version] 本次构建版本：v1.0.141 (sha da21b4ec, 2026-12-29 16:20)',
    )
  })

  it('未注入 __APP_VERSION__ 时 APP_VERSION 回落 dev 占位值', () => {
    expect(APP_VERSION).toEqual({ version: 'dev', sha: '', builtAt: '', dirty: false })
    expect(formatVersionLine(APP_VERSION)).toBe('vdev')
    expect(formatVersionDetail(APP_VERSION)).toBe('版本号：vdev\n构建时间：—\nGit 提交：—')
  })
})
