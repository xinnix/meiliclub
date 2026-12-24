import type { ArticleListItem } from '@/api/article'
import { describe, expect, it } from 'vitest'
import { pickPopupArticle } from './article-popup'

function article(overrides: Partial<ArticleListItem>): ArticleListItem {
  return {
    id: 'a1',
    title: '标题',
    isPinned: false,
    ...overrides,
  }
}

describe('pickPopupArticle 首页资讯弹窗选文', () => {
  it('无弹窗文章返回 null', () => {
    expect(pickPopupArticle([])).toBeNull()
    expect(pickPopupArticle([article({ id: 'a1' }), article({ id: 'a2' })])).toBeNull()
  })

  it('isPopup=false 不选中', () => {
    expect(pickPopupArticle([article({ id: 'a1', isPopup: false })])).toBeNull()
  })

  it('选中 isPopup=true 的文章（即使不是第一条）', () => {
    const target = article({ id: 'a2', title: '双旦活动', isPopup: true })
    expect(pickPopupArticle([article({ id: 'a1' }), target])).toEqual(target)
  })

  it('多篇同时为 true 时取第一篇兜底', () => {
    const first = article({ id: 'a1', isPopup: true })
    const second = article({ id: 'a2', isPopup: true })
    expect(pickPopupArticle([first, second])).toEqual(first)
  })
})
