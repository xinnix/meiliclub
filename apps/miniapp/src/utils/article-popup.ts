import type { ArticleListItem } from '@/api/article'

/**
 * 首页资讯弹窗选文：后台保证同一时间最多一篇 isPopup=true；这里取第一篇兜底。
 * 列表仍完整展示，弹窗只是叠在首页上的浮层，不影响轮播/精选内容。
 */
export function pickPopupArticle(articles: ArticleListItem[]): ArticleListItem | null {
  return articles.find((article) => article.isPopup === true) ?? null
}
