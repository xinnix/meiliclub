import { API_ENDPOINTS } from '@/config/api'
/**
 * 销售顾问 API
 */
import { http } from '@/utils/http'

export interface StaffMember {
  id: string
  name: string
  title?: string
  bio?: string
  avatar?: string
  qrUrl?: string
}

export const staffApi = {
  list: () => http.get<StaffMember[]>(API_ENDPOINTS.employees),
}
