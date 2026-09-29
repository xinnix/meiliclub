import { API_ENDPOINTS } from '@/config/api'
/**
 * 用户相关 API
 */
import { http } from '@/utils/http'

export interface LoginParams {
  username: string
  password: string
}

export interface RegisterParams {
  username: string
  email: string
  password: string
}

export interface UserInfo {
  id: string
  username: string
  email: string
  firstName?: string
  lastName?: string
  avatar?: string
  phone?: string
}

export interface AuthResponse {
  user: UserInfo
  accessToken: string
  refreshToken: string
}

export const authApi = {
  /**
   * 用户登录
   */
  login: (params: LoginParams) => {
    return http.post<AuthResponse>(API_ENDPOINTS.login, params)
  },

  /**
   * 用户注册
   */
  register: (params: RegisterParams) => {
    return http.post<AuthResponse>(API_ENDPOINTS.register, params)
  },

  /**
   * 用户登出
   */
  logout: (refreshToken?: string) => {
    return http.post(API_ENDPOINTS.logout, {
      refreshToken: refreshToken || uni.getStorageSync('refreshToken') || '',
    })
  },

  /**
   * 获取用户信息
   */
  getProfile: () => {
    return http.get<UserInfo>(API_ENDPOINTS.profile)
  },

  /**
   * 微信登录
   */
  wechatLogin: (code: string) => http.post<AuthResponse>(API_ENDPOINTS.wechatLogin, { code }),

  /**
   * 微信手机号授权绑定：getPhoneNumber 的 code 换手机号并写入用户资料
   */
  bindPhone: (code: string) =>
    http.post<{ phoneNumber: string }>(API_ENDPOINTS.bindPhone, { code }),
}
