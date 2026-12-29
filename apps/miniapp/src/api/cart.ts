import type { MallProduct } from '@/api/mall'
/**
 * 购物车 API：小程序端服务端存储（微信静默登录，userId 由 JWT 注入）
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface CartItem {
  id: string
  productId: string
  quantity: number
  createdAt?: string
  product?: Pick<MallProduct, 'id' | 'name' | 'slug' | 'coverImage' | 'priceFen'> & {
    status?: string
    /** 售卖库存；null/缺省 = 不限（或旧后端未返回），0 = 售罄 */
    stock?: number | null
    /** 所属分类为仅展示不售卖：不可结算 */
    displayOnly?: boolean
  }
}

export const cartApi = {
  list: () => http.get<CartItem[]>(API_ENDPOINTS.mallCart),
  add: (data: { productId: string; quantity?: number }) =>
    http.post<CartItem>(API_ENDPOINTS.mallCart, data),
  updateQuantity: (id: string, quantity: number) =>
    http.put<CartItem>(API_ENDPOINTS.mallCartDetail(id), { quantity }),
  remove: (id: string) => http.delete<{ id: string }>(API_ENDPOINTS.mallCartDetail(id)),
  clear: () => http.delete<{ cleared: number }>(API_ENDPOINTS.mallCart),
}
