/**
 * 用户端小程序字号地板静态守护测试（SSOT：apps/miniapp/DESIGN.md「可读性地板 Rule」）：
 * 1. 全站禁止 <22rpx（18–21rpx 清零，23rpx 收口到 24rpx）；
 * 2. 22rpx 仅允许出现在 pill / tag / badge / 装饰对勾等紧凑徽标选择器（显式白名单）；
 * 3. 品牌副标 mixin（mc-brand-sub）及其调用不得低于 24rpx。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const MINIAPP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SRC_DIR = path.join(MINIAPP_ROOT, 'src')

const SCAN_EXTS = new Set(['.vue', '.scss', '.css'])
const EXCLUDE_DIRS = new Set(['iconfont'])

/** 允许保留 22rpx 的紧凑徽标选择器白名单（均为 pill / tag / badge / 对勾符号） */
const ALLOWED_22_SELECTORS = new Set<string>([
  // 胶囊 / 标签 / 角标
  '.ai-content-notice-badge',
  '.news-tag-text',
  '.advisor-title',
  '.sync-pill',
  '.pending-pill',
  '.guide-badge',
  '.staff-title',
  '.live-badge-text',
  '.notice-badge-text',
  '.claim-kind-tag-text',
  '.news-category-text',
  '.rc-source',
  '.bound-tag',
  '.chip-text',
  '.wg-pill-text',
  '.wg-item-kind',
  '.db-role-pill__text',
  '.db-head-pill',
  '.db-stopped-tag',
  '.category-tag-text',
  '.pin-badge',
  '.soldout-badge-text',
  '.wg-entry-tag',
  '.redeem-badge',
  '.drawer-coupon-min',
  '.result-channel',
  '.vf-hint-pill',
  '.adv-tag',
  '.hero-badge-text',
  '.ticket-tag',
  '.ticket-kind-pill-text',
  '.item-tag',
  '.mall-coupon-min',
  '.pending-badge-text',
  '.pending-row-kind',
  '.level-badge-text',
  '.default-tag-text',
  '.sold-out-tag',
  '.display-only-tag',
  '.comment-official-tag',
  '.gallery-badge-text',
  '.meta-pill',
  '.concern-tag',
  '.bound-badge-text',
  '.ticket-picked',
  '.tl-badge text',
  // 对勾符号（非文字，受控容器内装饰）
  '.check-icon',
  '.tick-mark',
  '.check-mark',
])

interface FontSizeHit {
  file: string
  line: number
  selector: string
  value: number
  raw: string
}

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

/** 提取 .vue 的 <style> 段落（保留内部换行，便于行号定位）；.scss/.css 取全文 */
function extractStyleBlocks(
  file: string,
  content: string,
): Array<{ offsetLine: number; text: string }> {
  if (!file.endsWith('.vue')) return [{ offsetLine: 0, text: content }]
  const blocks: Array<{ offsetLine: number; text: string }> = []
  for (const m of content.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    const offsetLine = content.slice(0, m.index).split('\n').length - 1
    blocks.push({ offsetLine, text: m[1] })
  }
  return blocks
}

function scanFontSizes(): FontSizeHit[] {
  const hits: FontSizeHit[] = []
  for (const file of listSourceFiles(SRC_DIR)) {
    const content = readFileSync(file, 'utf8')
    const rel = path.relative(MINIAPP_ROOT, file)
    for (const block of extractStyleBlocks(file, content)) {
      // 去除块注释，保留换行以维持行号
      const cleaned = block.text.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '))
      const lines = cleaned.split('\n')
      const stack: string[] = []
      let selectorBuf = ''

      for (let i = 0; i < lines.length; i++) {
        let line = lines[i]
        // 行首 // 注释跳过
        if (line.trim().startsWith('//')) continue
        // 处理选择器/花括号与声明
        const braceIdx = line.indexOf('{')
        const closeIdx = line.indexOf('}')
        if (braceIdx >= 0) {
          const before = line.slice(0, braceIdx)
          selectorBuf = `${selectorBuf} ${before}`
          stack.push(selectorBuf.replace(/\s+/g, ' ').trim())
          selectorBuf = ''
          line = line.slice(braceIdx + 1)
        }
        for (const fm of line.matchAll(/font-size:\s*([0-9.]+)rpx/g)) {
          hits.push({
            file: rel,
            line: block.offsetLine + i + 1,
            selector: stack[stack.length - 1] ?? '',
            value: Number(fm[1]),
            raw: fm[0],
          })
        }
        if (closeIdx >= 0 || line.includes('}')) {
          // 弹出本行关闭的块（按出现次数）
          const closes = lines[i].split('}').length - 1
          for (let c = 0; c < closes && stack.length; c++) stack.pop()
        }
        if (braceIdx < 0 && closeIdx < 0) {
          selectorBuf = ''
        }
      }
    }
  }
  return hits
}

describe('miniapp 字号地板防回归守护', () => {
  const hits = scanFontSizes()

  it('src/ 中不存在 <22rpx 的字号声明（18–21rpx 清零、23rpx 收口到 24rpx）', () => {
    const offenders = hits
      .filter((h) => h.value < 22)
      .map((h) => `${h.file}:${h.line} [${h.selector}] ${h.raw}`)
    expect(offenders).toEqual([])
  })

  it('22rpx 仅允许出现在 pill/tag/badge/对勾符号白名单选择器', () => {
    const offenders = hits
      .filter((h) => h.value === 22 && !ALLOWED_22_SELECTORS.has(h.selector))
      .map((h) => `${h.file}:${h.line} [${h.selector}] ${h.raw}`)
    expect(offenders).toEqual([])
  })

  it('白名单无失效条目（避免白名单腐化）', () => {
    const used = new Set(hits.filter((h) => h.value === 22).map((h) => h.selector))
    const stale = [...ALLOWED_22_SELECTORS].filter((s) => !used.has(s))
    expect(stale).toEqual([])
  })

  it('品牌副标 mixin 默认值与 AppNavBar 调用均 ≥24rpx', () => {
    const uniScss = readFileSync(path.join(SRC_DIR, 'uni.scss'), 'utf8')
    const mixinDefault = /@mixin\s+mc-brand-sub\(\s*\$size:\s*([0-9.]+)rpx/.exec(uniScss)
    expect(mixinDefault).not.toBeNull()
    expect(Number(mixinDefault![1])).toBeGreaterThanOrEqual(24)

    const navBar = readFileSync(path.join(SRC_DIR, 'components/AppNavBar.vue'), 'utf8')
    const call = /@include\s+mc-brand-sub\(\s*\$size:\s*([0-9.]+)rpx/.exec(navBar)
    expect(call).not.toBeNull()
    expect(Number(call![1])).toBeGreaterThanOrEqual(24)
  })
})
