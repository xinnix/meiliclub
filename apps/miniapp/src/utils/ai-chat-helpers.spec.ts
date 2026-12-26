import { describe, expect, it } from 'vitest'
import {
  buildSessionTitle,
  groupSessionsByTime,
  isAiFabHiddenRoute,
  normalizeRoutePath,
  parseInlineMarkdown,
  parseLightMarkdown,
} from './ai-chat-helpers'

describe('buildSessionTitle', () => {
  it('折叠空白并截断到 18 字', () => {
    expect(buildSessionTitle('  帮我查一下  订单  ')).toBe('帮我查一下 订单')
    expect(buildSessionTitle('12345678901234567890')).toBe('123456789012345678…')
    expect(buildSessionTitle('   ')).toBe('新对话')
  })
})

describe('groupSessionsByTime', () => {
  const now = new Date(2026, 11, 26, 12, 0, 0).getTime()
  const day = 24 * 60 * 60 * 1000

  it('按今天 / 近 7 天 / 更早分组并倒序', () => {
    const sessions = [
      { id: 'old', updatedAt: now - 30 * day },
      { id: 'today1', updatedAt: now - 1000 },
      { id: 'today2', updatedAt: now - 500 },
      { id: 'recent', updatedAt: now - 3 * day },
    ]
    const groups = groupSessionsByTime(sessions, now)
    expect(groups.map((g) => g.label)).toEqual(['今天', '近 7 天', '更早'])
    expect(groups[0].items.map((s) => s.id)).toEqual(['today2', 'today1'])
    expect(groups[1].items.map((s) => s.id)).toEqual(['recent'])
    expect(groups[2].items.map((s) => s.id)).toEqual(['old'])
  })

  it('无会话返回空数组', () => {
    expect(groupSessionsByTime([], now)).toEqual([])
  })
})

describe('路由归一化与悬浮球隐藏', () => {
  it('归一化去 query 与补前导斜杠', () => {
    expect(normalizeRoutePath('pages/index?x=1')).toBe('/pages/index')
    expect(normalizeRoutePath('/pages/login')).toBe('/pages/login')
    expect(normalizeRoutePath('')).toBe('')
  })

  it('独立对话页与登录页隐藏，其余展示', () => {
    expect(isAiFabHiddenRoute('pages/assistant')).toBe(true)
    expect(isAiFabHiddenRoute('/pages/assistant/index?q=a')).toBe(true)
    expect(isAiFabHiddenRoute('/pages/login')).toBe(true)
    expect(isAiFabHiddenRoute('pages/login?redirect=1')).toBe(true)
    expect(isAiFabHiddenRoute('/pages/index')).toBe(false)
    expect(isAiFabHiddenRoute('')).toBe(false)
  })
})

describe('轻量 Markdown', () => {
  it('解析加粗与行内代码', () => {
    expect(parseInlineMarkdown('前 **重点** 和 `code` 后')).toEqual([
      { type: 'text', text: '前 ' },
      { type: 'bold', text: '重点' },
      { type: 'text', text: ' 和 ' },
      { type: 'code', text: 'code' },
      { type: 'text', text: ' 后' },
    ])
  })

  it('空行返回空白 span', () => {
    expect(parseInlineMarkdown('')).toEqual([{ type: 'text', text: '' }])
  })

  it('解析标题 / 无序 / 有序 / 段落', () => {
    const blocks = parseLightMarkdown('# 标题\n- 条目一\n1. 第一步\n正文段落')
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'ul', 'ol', 'paragraph'])
    expect(blocks[1].marker).toBe('•')
    expect(blocks[2].marker).toBe('1.')
    expect(blocks[3].spans[0].text).toBe('正文段落')
  })

  it('空内容返回空数组', () => {
    expect(parseLightMarkdown('')).toEqual([])
  })
})
