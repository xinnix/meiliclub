import type { BuildVersionInfo } from './build-version'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { computeBuildVersion } from './build-version'

/** 在指定目录执行 git 命令；git 不可用 / 非仓库时返回 null */
function runGit(args: string[], cwd: string): string | null {
  try {
    const output = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return output.trim()
  } catch {
    return null
  }
}

/**
 * 采集构建期版本信息。
 * @param miniappRoot apps/miniapp 目录（git 路径参数均相对该目录）
 */
export function collectBuildVersion(miniappRoot: string, now: Date = new Date()): BuildVersionInfo {
  const countRaw = runGit(['rev-list', '--count', 'HEAD', '--', '.'], miniappRoot)
  const commitCount = countRaw !== null && /^\d+$/.test(countRaw) ? Number(countRaw) : null

  const shaRaw = runGit(['rev-parse', '--short', 'HEAD'], miniappRoot)
  const sha = shaRaw !== null && shaRaw !== '' ? shaRaw : null

  // --porcelain 输出为空表示工作区干净；git 不可用时按干净处理（无 git 兜底分支本身不带 dirty）。
  // 排除 Vite 加载配置时在项目内生成的临时文件（vite.config.ts.timestamp-*.mjs），否则每次构建都会被误判为 dirty
  const status = runGit(
    ['status', '--porcelain', '--', '.', ':(exclude)*.timestamp-*.mjs'],
    miniappRoot,
  )
  const dirty = status !== null && status !== ''

  return computeBuildVersion({ commitCount, sha, dirty, now })
}

/** 将版本信息写入产物目录的 version.json，供线上排查静态确认 */
export function writeVersionJson(outDir: string, info: BuildVersionInfo): string {
  mkdirSync(outDir, { recursive: true })
  const target = path.join(outDir, 'version.json')
  writeFileSync(target, `${JSON.stringify(info, null, 2)}\n`, 'utf8')
  return target
}
