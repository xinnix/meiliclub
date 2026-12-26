import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * mp-weixin 模板绑定防回归：
 * uni-app 的 mp-weixin 编译器会把与 WXML 内建属性同名的 setup 绑定当成保留属性处理，
 * 导致编译产物里该变量声明被吞掉（如 `const hidden = computed(...)` 被丢掉、
 * wxml `wx:if` 指向未定义的 `_a_hidden`，组件永远不渲染）。
 * 这里扫描 src 下所有 SFC，禁止在 <script setup> 顶层用 WXML 保留名声明并在模板中引用。
 */
const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WXML_RESERVED_BINDINGS = ['hidden']

function listVueFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) {
      files.push(...listVueFiles(full))
    } else if (entry.endsWith('.vue')) {
      files.push(full)
    }
  }
  return files
}

function findReservedBindingConflicts(content: string): string[] {
  let script = ''
  for (const match of content.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\bsetup\b/.test(match[1])) {
      script = match[2]
      break
    }
  }
  const templateMatch = content.match(/<template(?:\s[^>]*)?>([\s\S]*)<\/template>/)
  if (!script || !templateMatch) return []
  const template = templateMatch[1]
  const conflicts: string[] = []
  for (const name of WXML_RESERVED_BINDINGS) {
    const declared = new RegExp(`\\b(?:const|let|var|function)\\s+${name}\\b`).test(script)
    const usedInTemplate = new RegExp(`\\b${name}\\b`).test(template)
    if (declared && usedInTemplate) conflicts.push(name)
  }
  return conflicts
}

describe('mp-weixin 模板绑定防回归', () => {
  it('src 下 SFC 不在 setup 顶层声明 WXML 保留属性名（hidden）并在模板中引用', () => {
    const offenders = listVueFiles(SRC_DIR).flatMap((file) =>
      findReservedBindingConflicts(readFileSync(file, 'utf8')).map(
        (name) => `${path.relative(SRC_DIR, file)}: ${name}`,
      ),
    )
    expect(offenders).toEqual([])
  })

  it('aiFloatingAssistant 根节点显示控制使用安全绑定名 fabHidden', () => {
    const source = readFileSync(path.join(SRC_DIR, 'components/ai/AiFloatingAssistant.vue'), 'utf8')
    expect(source).toContain('const fabHidden = computed(')
    expect(source).toContain('v-if="!fabHidden"')
    expect(source).not.toMatch(/\bconst\s+hidden\b/)
  })
})
