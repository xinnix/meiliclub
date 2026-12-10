/**
 * 今日一句护肤 tips API（2026-12-10）
 * GET /home/tips：登录态专属（未登录前端不调，走品牌句兜底）；
 * 后端按肤质/季节/偏好打分发池，出参仅 { items: [{ id, content }] }。
 * 后端：apps/api/src/modules/home/home.controller.ts
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface HomeTipsItem {
  id: string
  content: string
}

export const tipsApi = {
  /** 护肤 tips 池（≤8 条）；失败/空池由调用方回落品牌句 */
  async get() {
    return http.get<{ items: HomeTipsItem[] }>(API_ENDPOINTS.homeTips, undefined, {
      showLoading: false,
    })
  },
}
