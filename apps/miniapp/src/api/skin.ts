/**
 * 测肤 API（A-P2，定制方案 §7.3）
 * 提交走 multipart（照片 + 问卷 JSON + consent），VLM 评估最长 60s，超时单独放大。
 */
import { API_CONFIG } from '@/config/api'
import { http } from '@/utils/http'

export interface SkinQuestion {
  key: string
  question: string
  options: readonly string[]
}

export interface SkinMeta {
  enabled: boolean
  questions: SkinQuestion[]
  todayUsed: number
  todayLimit: number
  remaining: number
}

export interface SkinRecommendItem {
  productId: string
  name: string
  reason: string
  price: number // 元（展示用）
  kind: 'service' | 'goods'
}

export interface SkinReportView {
  id: string
  source: string
  reportedAt: string
  metrics: Record<string, { level: number; label: string }>
  skinType: string
  concerns: string[]
  summary: string
  advice: string[]
  answers?: Record<string, string> | null
  recommend: { items: SkinRecommendItem[] } | null
  hasPhoto: boolean
}

export const skinApi = {
  async getMeta() {
    return http.get<SkinMeta>('/skin/meta', undefined, { showLoading: false })
  },
  async listReports(options?: { showLoading?: boolean }) {
    return http.get<SkinReportView[]>('/skin/reports', undefined, options)
  },
  async getReport(id: string) {
    return http.get<SkinReportView>(`/skin/reports/${id}`)
  },
  async deletePhoto(id: string) {
    return http.delete<{ deleted: boolean }>(`/skin/reports/${id}/photo`)
  },
  /** 提交软测肤：multipart 上传，评估含一次 VLM 调用，超时放大到 120s */
  submitSoftTest(filePath: string, answers: Record<string, string>): Promise<SkinReportView> {
    const token = uni.getStorageSync('token')
    return new Promise((resolve, reject) => {
      uni.uploadFile({
        url: `${API_CONFIG.baseURL}/skin/soft`,
        filePath,
        name: 'image',
        formData: { consent: 'true', answers: JSON.stringify(answers) },
        header: {
          Authorization: token ? `Bearer ${token}` : '',
        },
        timeout: 120000,
        success: (res) => {
          if (res.statusCode === 200 || res.statusCode === 201) {
            try {
              const response = JSON.parse(res.data) as {
                success: boolean
                data?: SkinReportView
                message?: string
              }
              if (response.success && response.data) resolve(response.data)
              else reject(response)
            } catch {
              reject(new Error('响应解析失败'))
            }
          } else {
            try {
              reject(JSON.parse(res.data))
            } catch {
              reject(new Error(`提交失败（${res.statusCode}）`))
            }
          }
        },
        fail: (err) => reject(new Error(err.errMsg || '网络请求失败')),
      })
    })
  },
}
