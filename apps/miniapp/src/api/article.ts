/**
 * 资讯 API：文章公开只读（复用 article 模块 REST 端点）
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface ArticleListItem {
  id: string
  title: string
  summary?: string
  coverImage?: string
  category?: string
  isPinned: boolean
  publishedAt?: string
  viewCount?: number
}

export interface ArticleDetail extends ArticleListItem {
  content: string
}

export const articleApi = {
  list: (limit = 20) => http.get<ArticleListItem[]>(API_ENDPOINTS.articles, { limit }),
  getById: (id: string) => http.get<ArticleDetail>(API_ENDPOINTS.articleDetail(id)),
}
