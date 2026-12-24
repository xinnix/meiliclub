/**
 * 用户端服务目录 API（P1 展示层，公开只读）
 * 类型对齐后端 GET /services/catalog 与 GET /services/:id 出参。
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface ServiceCategoryChild {
  id: string
  name: string
  parentId: string
  sort: number
  serviceCount: number
}

export interface ServiceCategoryNode {
  id: string
  name: string
  parentId: null
  sort: number
  serviceCount: number
  children: ServiceCategoryChild[]
}

export interface ServiceCard {
  id: string
  name: string
  coverImage: string | null
  priceFen: number
  originalPriceFen: number | null
  durationMin: number | null
  categoryId: string | null
  categoryName: string | null
  parentCategoryId: string | null
}

export interface ServiceCatalogResult {
  categories: ServiceCategoryNode[]
  items: ServiceCard[]
}

export interface ServiceStore {
  id: string
  name: string
  city: string | null
  address: string | null
  phone: string | null
  image: string | null
  latitude: number | null
  longitude: number | null
  distanceMeters: number | null
}

export interface ServiceDetail {
  id: string
  name: string
  description: string | null
  durationMin: number | null
  priceFen: number
  originalPriceFen: number | null
  coverImage: string | null
  images: string[]
  concerns: string[]
  categoryId: string | null
  categoryName: string | null
  parentCategoryName: string | null
  stores: ServiceStore[]
}

export const serviceApi = {
  getCatalog: (params?: { categoryId?: string; q?: string }) =>
    http.get<ServiceCatalogResult>(API_ENDPOINTS.servicesCatalog, params, {
      showLoading: false,
    }),

  /** 传 lat/lng 时门店按距离升序并带 distanceMeters；未传则保持配置顺序 */
  getDetail: (id: string, params?: { lat?: number; lng?: number }) =>
    http.get<ServiceDetail>(API_ENDPOINTS.serviceDetail(id), params, {
      showLoading: false,
    }),
}
