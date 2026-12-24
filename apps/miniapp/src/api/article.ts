/**
 * 资讯 API：文章公开只读 + 评论互动（复用 article 模块 REST 端点，M5-N2）
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

/** 展示类型：普通=资讯列表条目；头图=资讯/首页顶部头图位；弹窗=打开首页/资讯时弹窗展示 */
export type ArticleDisplayType = 'NORMAL' | 'BANNER' | 'POPUP'

export interface ArticleListItem {
  id: string
  title: string
  summary?: string
  coverImage?: string
  category?: string
  isPinned: boolean
  /** 首页弹窗（兼容旧开关）：同一时间仅一篇为 true；与 displayType=POPUP 同为弹窗候选 */
  isPopup?: boolean
  /** 缺省按 NORMAL 处理（兼容旧接口响应） */
  displayType?: ArticleDisplayType
  publishedAt?: string
  viewCount?: number
}

export interface ArticleDetail extends ArticleListItem {
  content: string
}

/** 评论作者类型：顾客/员工/总部官方回复（金标展示） */
export type ArticleCommentAuthorType = 'USER' | 'STAFF' | 'ADMIN_OFFICIAL'

export interface ArticleComment {
  id: string
  authorType: ArticleCommentAuthorType
  authorName: string
  authorRole?: string | null
  storeName?: string | null
  content: string
  likesCount: number
  createdAt: string
  /** 仅「我」发出的评论/我的点赞视角返回，公开列表无此字段 */
  myLiked?: boolean
}

export interface ArticleCommentPage {
  data: ArticleComment[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export const articleApi = {
  list: (limit = 20) => http.get<ArticleListItem[]>(API_ENDPOINTS.articles, { limit }),
  getById: (id: string) => http.get<ArticleDetail>(API_ENDPOINTS.articleDetail(id)),
  /** 公开评论列表（未登录可读） */
  getComments: (id: string, page = 1, pageSize = 20) =>
    http.get<ArticleComment[]>(API_ENDPOINTS.articleComments(id), { page, pageSize }),
  /** 顾客评论（需登录；违禁词命中 422，message 带命中词提示） */
  addComment: (id: string, content: string) =>
    http.post<ArticleComment>(API_ENDPOINTS.articleComments(id), { content }),
  /** 顾客点赞开关（需登录；已赞再调 = 取消） */
  toggleCommentLike: (commentId: string) =>
    http.post<{ liked: boolean; likesCount: number }>(API_ENDPOINTS.articleCommentLike(commentId)),
}
