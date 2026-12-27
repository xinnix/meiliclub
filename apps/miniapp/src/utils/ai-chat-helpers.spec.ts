import { describe, expect, it } from 'vitest'
import {
  AI_FAB_HINT_STORAGE_KEY,
  buildSessionTitle,
  consumeAiFabHint,
  DEFAULT_ASSISTANT_QUICK_QUESTIONS,
  fillWelcomeSuggestions,
  groupSessionsByTime,
  isAiFabHiddenRoute,
  normalizeRoutePath,
  parseInlineMarkdown,
  parseLightMarkdown,
  resolveWelcomeGreeting,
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

describe('空态欢迎页推荐提问补齐', () => {
  it('优先使用接口 quickQuestions，不足 3 条用兜底问题补齐', () => {
    expect(fillWelcomeSuggestions(['怎么用？'])).toEqual([
      '怎么用？',
      DEFAULT_ASSISTANT_QUICK_QUESTIONS[0],
      DEFAULT_ASSISTANT_QUICK_QUESTIONS[1],
    ])
  })

  it('去空去重并裁剪到 3 条，不重复填充', () => {
    expect(
      fillWelcomeSuggestions(
        ['  有什么推荐？ ', '', '有什么推荐？', '怎么查订单？', '积分怎么用？', '第四条'],
        DEFAULT_ASSISTANT_QUICK_QUESTIONS,
      ),
    ).toEqual(['有什么推荐？', '怎么查订单？', '积分怎么用？'])
    expect(fillWelcomeSuggestions([], ['A', 'B', 'C', 'D'])).toEqual(['A', 'B', 'C'])
  })

  it('主问题与兜底重复时跳过重复项', () => {
    expect(
      fillWelcomeSuggestions(
        ['我的订单到哪了？', '有什么推荐？'],
        DEFAULT_ASSISTANT_QUICK_QUESTIONS,
      ),
    ).toEqual(['我的订单到哪了？', '有什么推荐？', '换季脸紧绷，先补哪个？'])
  })
})

describe('空态欢迎副标题', () => {
  it('剥离重复的「你好，我是小芬」前缀', () => {
    expect(resolveWelcomeGreeting('你好，我是小芬～可以帮你介绍商品、查订单、查积分')).toBe(
      '可以帮你介绍商品、查订单、查积分',
    )
    expect(resolveWelcomeGreeting('商品、订单、积分的事都可以问我～')).toBe(
      '商品、订单、积分的事都可以问我～',
    )
  })

  it('空值或只有前缀时回落默认问候语', () => {
    expect(resolveWelcomeGreeting('', undefined)).toBe('商品、订单、积分的事，问我就行')
    expect(resolveWelcomeGreeting('你好，我是小芬～')).toBe('商品、订单、积分的事，问我就行')
  })
})

describe('悬浮球首次轻引导存储', () => {
  it('首次返回 true 并写入标记，再次返回 false', () => {
    const store: Record<string, unknown> = {}
    const read = (key: string) => store[key]
    const write = (key: string, value: unknown) => {
      store[key] = value
    }
    expect(consumeAiFabHint(read, write)).toBe(true)
    expect(store[AI_FAB_HINT_STORAGE_KEY]).toBe(true)
    expect(consumeAiFabHint(read, write)).toBe(false)
  })

  it('兼容字符串 / 数字已展示标记', () => {
    expect(
      consumeAiFabHint(
        () => '1',
        () => {},
      ),
    ).toBe(false)
    expect(
      consumeAiFabHint(
        () => true,
        () => {},
      ),
    ).toBe(false)
    expect(
      consumeAiFabHint(
        () => 1,
        () => {},
      ),
    ).toBe(false)
    expect(
      consumeAiFabHint(
        () => '',
        () => {},
      ),
    ).toBe(true)
  })
})
