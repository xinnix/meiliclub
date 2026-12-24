import type { ArticleListItem } from '@/api/article'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  articlePopupDismissedKey,
  isArticlePopupDismissed,
  markArticlePopupDismissed,
  pickBannerArticles,
  pickNormalArticles,
  pickPopupArticle,
} from './article-display'

/**
 * 资讯展示类型纯逻辑单测：头图/普通/弹窗三档分流 + 弹窗按文章按天频控。
 */

const BASE_TIME = new Date(2026, 11, 10, 9, 30).getTime()

function makeUniMock(storage: Record<string, unknown> = {}) {
  return {
    getStorageSync: vi.fn((key: string) => storage[key]),
    setStorageSync: vi.fn((key: string, value: unknown) => {
      storage[key] = value
    }),
  }
}

function article(
  id: string,
  displayType?: ArticleListItem['displayType'],
  isPinned = false,
): ArticleListItem {
  return { id, title: `标题${id}`, isPinned, displayType }
}

beforeEach(() => {
  vi.useFakeTimers({ now: BASE_TIME })
  vi.stubGlobal('uni', makeUniMock())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pickBannerArticles（头图）', () => {
  it('只取 BANNER；置顶优先，最多 5 条', () => {
    const list = [
      article('n1', 'NORMAL', true),
      article('p1', 'POPUP', true),
      article('b1', 'BANNER'),
      article('b2', 'BANNER', true),
      article('b3', 'BANNER'),
      article('b4', 'BANNER'),
      article('b5', 'BANNER'),
      article('b6', 'BANNER', true),
    ]
    expect(pickBannerArticles(list).map((a) => a.id)).toEqual(['b2', 'b6', 'b1', 'b3', 'b4'])
  })

  it('没有 BANNER 返回空数组（旧数据走普通列表）', () => {
    expect(pickBannerArticles([article('n1'), article('p1', 'POPUP')])).toEqual([])
  })
})

describe('pickNormalArticles（普通）', () => {
  it('缺省 displayType 的旧数据按 NORMAL 保留，BANNER/POPUP 不进列表', () => {
    const list = [
      article('legacy'),
      article('n1', 'NORMAL'),
      article('b1', 'BANNER'),
      article('p1', 'POPUP'),
    ]
    expect(pickNormalArticles(list).map((a) => a.id)).toEqual(['legacy', 'n1'])
  })
})

describe('pickPopupArticle（弹窗）', () => {
  it('取首条未关闭的 POPUP；普通/头图不参与', () => {
    const list = [
      article('n1', 'NORMAL'),
      article('b1', 'BANNER'),
      article('p1', 'POPUP'),
      article('p2', 'POPUP'),
    ]
    expect(pickPopupArticle(list)?.id).toBe('p1')
  })

  it('当天关闭后不再弹，且同天跳过已关闭项取下一条；次日恢复', () => {
    const list = [article('p1', 'POPUP'), article('p2', 'POPUP')]
    markArticlePopupDismissed('p1')
    expect(isArticlePopupDismissed('p1')).toBe(true)
    expect(pickPopupArticle(list)?.id).toBe('p2')

    vi.setSystemTime(BASE_TIME + 24 * 60 * 60 * 1000)
    expect(isArticlePopupDismissed('p1')).toBe(false)
    expect(pickPopupArticle(list)?.id).toBe('p1')
  })

  it('storage key 按文章 + 本地日期隔离', () => {
    expect(articlePopupDismissedKey('p1')).toBe('article_popup_dismissed_p1_20261210')
    expect(articlePopupDismissedKey('p2')).not.toBe(articlePopupDismissedKey('p1'))
  })

  it('storage 读写抛异常时降级：不抛错、按未关闭处理', () => {
    vi.stubGlobal('uni', {
      getStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
      setStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    expect(isArticlePopupDismissed('p1')).toBe(false)
    expect(() => markArticlePopupDismissed('p1')).not.toThrow()
    expect(pickPopupArticle([article('p1', 'POPUP')])?.id).toBe('p1')
  })

  it('兼容旧开关 isPopup=true 也作为弹窗候选（与 displayType=POPUP 合并）', () => {
    const legacy = { ...article('legacyPopup', undefined), isPopup: true }
    expect(pickPopupArticle([article('n1', 'NORMAL'), legacy])?.id).toBe('legacyPopup')
    // 旧开关仍在普通列表中展示（不改变既有列表归属）
    expect(pickNormalArticles([legacy]).map((a) => a.id)).toEqual(['legacyPopup'])
  })

  it('没有 POPUP 资讯返回 null', () => {
    expect(pickPopupArticle([article('n1', 'NORMAL'), article('b1', 'BANNER')])).toBeNull()
  })
})
