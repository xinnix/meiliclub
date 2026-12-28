/**
 * 用户端小程序色彩体系静态守护测试（SSOT：DESIGN.md / src/uni.scss / src/config/theme.ts）：
 * 1. 禁止旧「如故 Remo」玫瑰豆沙/暖米残留色回流 src/；
 * 2. 禁止员工端 staffapp 漂移紫（#6e4bc4 / #5b38b2 / #7c5ce0）倒灌用户端；
 * 3. 锁定 5 核心品牌色在 theme.ts / uni.scss / App.vue / pages.config.ts / theme.json 五处 SSOT 一致；
 * 4. 守护小芬徽标（TodayForYouCard / AiFloatingAssistant）不回流青柠色。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import pagesConfig from '../../pages.config'
import { MC_COLORS } from './theme'

const MINIAPP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SRC_DIR = path.join(MINIAPP_ROOT, 'src')

const FORBIDDEN_LEGACY_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: '旧豆沙主色 #8e4553', pattern: /#8e4553\b/i },
  { label: '旧豆沙 rgba(142, 69, 83)', pattern: /rgba?\(\s*142\s*,\s*69\s*,\s*83\b/i },
  { label: '旧樱粉 #c4737e', pattern: /#c4737e\b/i },
  { label: '旧奶油米 #fbf7f4', pattern: /#fbf7f4\b/i },
  { label: '旧奶油米 rgba(251, 247, 244)', pattern: /rgba?\(\s*251\s*,\s*247\s*,\s*244\b/i },
  { label: '旧豆沙粉底 #f2d5d8', pattern: /#f2d5d8\b/i },
  { label: '旧暖米底 #faf5f1', pattern: /#faf5f1\b/i },
]

const FORBIDDEN_STAFF_PURPLE_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: '员工端漂移紫 #6e4bc4', pattern: /#6e4bc4\b/i },
  { label: '员工端漂移紫 rgba(110, 75, 196)', pattern: /rgba?\(\s*110\s*,\s*75\s*,\s*196\b/i },
  { label: '员工端深紫 #5b38b2', pattern: /#5b38b2\b/i },
  { label: '员工端亮紫 #7c5ce0', pattern: /#7c5ce0\b/i },
]

const SCAN_EXTS = new Set(['.vue', '.ts', '.scss', '.css', '.json'])
const EXCLUDE_DIRS = new Set(['iconfont'])

function listSourceFiles(dir: string): string[] {
  const result: string[] = []
  for (const entry of readdirSync(dir)) {
    if (EXCLUDE_DIRS.has(entry)) continue
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      result.push(...listSourceFiles(full))
    } else if (SCAN_EXTS.has(path.extname(entry)) && !entry.endsWith('.spec.ts')) {
      result.push(full)
    }
  }
  return result
}

function scanOffenders(patterns: ReadonlyArray<{ label: string; pattern: RegExp }>): string[] {
  const offenders: string[] = []
  for (const file of listSourceFiles(SRC_DIR)) {
    const content = readFileSync(file, 'utf8')
    const rel = path.relative(MINIAPP_ROOT, file)
    const lines = content.split('\n')
    for (let i = 0; i < lines.length; i++) {
      for (const { label, pattern } of patterns) {
        if (pattern.test(lines[i])) {
          offenders.push(`${rel}:${i + 1} [${label}]`)
        }
      }
    }
  }
  return offenders
}

describe('miniapp 色彩体系防回归守护', () => {
  it('src/ 中禁止出现旧「如故 Remo」玫瑰豆沙与暖米残留色', () => {
    expect(scanOffenders(FORBIDDEN_LEGACY_PATTERNS)).toEqual([])
  })

  it('src/ 中禁止出现员工端 staffapp 漂移紫（#6e4bc4 / #5b38b2 / #7c5ce0）', () => {
    expect(scanOffenders(FORBIDDEN_STAFF_PURPLE_PATTERNS)).toEqual([])
  })

  it('5 核心品牌色在 theme.ts / uni.scss / App.vue / pages.config.ts / theme.json 严格一致', () => {
    expect(MC_COLORS.bg.toLowerCase()).toBe('#f6f5f8')
    expect(MC_COLORS.purple.toLowerCase()).toBe('#6e47b0')
    expect(MC_COLORS.lilac.toLowerCase()).toBe('#efe8f7')
    expect(MC_COLORS.lime.toLowerCase()).toBe('#b7c85a')
    expect(MC_COLORS.cta.toLowerCase()).toBe('#1c1c22')

    const uniScss = readFileSync(path.join(SRC_DIR, 'uni.scss'), 'utf8').toLowerCase()
    expect(uniScss).toContain('$mc-bg: #f6f5f8;')
    expect(uniScss).toContain('$mc-purple: #6e47b0;')
    expect(uniScss).toContain('$mc-lilac: #efe8f7;')
    expect(uniScss).toContain('$mc-lime: #b7c85a;')
    expect(uniScss).toContain('$mc-cta: #1c1c22;')

    const appVue = readFileSync(path.join(SRC_DIR, 'App.vue'), 'utf8').toLowerCase()
    expect(appVue).toContain('--mc-bg: #f6f5f8;')
    expect(appVue).toContain('--mc-purple: #6e47b0;')
    expect(appVue).toContain('--mc-lilac: #efe8f7;')
    expect(appVue).toContain('--mc-lime: #b7c85a;')
    expect(appVue).toContain('--mc-cta: #1c1c22;')

    const themeJson = JSON.parse(readFileSync(path.join(SRC_DIR, 'theme.json'), 'utf8'))
    expect(themeJson.light.bgColor.toLowerCase()).toBe('#f6f5f8')
    expect(themeJson.light.tabSelectedColor.toLowerCase()).toBe('#6e47b0')

    expect((pagesConfig as any).tabBar?.selectedColor?.toLowerCase()).toBe('#6e47b0')
    expect((pagesConfig as any).globalStyle?.navigationBarBackgroundColor).toBe('@navBgColor')
  })

  it('小芬徽标（TodayForYouCard / AiFloatingAssistant）保持品牌紫底白标，不回流青柠色', () => {
    const todayCard = readFileSync(path.join(SRC_DIR, 'components/TodayForYouCard.vue'), 'utf8')
    const todaySparkBlock = todayCard.match(/\.today-head-spark\s*\{[^}]*\}/)?.[0] ?? ''
    expect(todaySparkBlock).toContain('$mc-purple')
    expect(todaySparkBlock).not.toMatch(/lime|#b7c85a|#e8edc8/i)

    const fab = readFileSync(path.join(SRC_DIR, 'components/ai/AiFloatingAssistant.vue'), 'utf8')
    const fabSparkBlock = fab.match(/\.aifab__spark\s*\{[^}]*\}/)?.[0] ?? ''
    expect(fabSparkBlock).toContain('$mc-purple')
    expect(fabSparkBlock).not.toMatch(/lime|#b7c85a|#e8edc8/i)
  })
})
