import { API_ENDPOINTS } from '@/config/api'
/**
 * 智能客服 API
 */
import { http } from '@/utils/http'

export interface CustomerServiceEntry {
  /** 企业 ID（wx.openCustomerServiceChat 用） */
  corpId: string
  /** 客服链接（wx.openCustomerServiceChat extInfo.url 用） */
  url: string
  /** 引导页欢迎语（空则用前端内置默认） */
  welcome: string
}

export const customerServiceApi = {
  getEntry: () => http.get<CustomerServiceEntry>(API_ENDPOINTS.customerServiceEntry),
}
