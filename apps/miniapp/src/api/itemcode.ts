/**
 * 一物一码扫码旅程 API（A-P1）：品牌路由、验真、领取、领取结果轮询。
 * 契约见 @meiliclub/shared open-mall-contract；后端端点在
 * apps/api modules/itemcode/rest/itemcode-app.controller。
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

/** 码链接路径末段（密文 base64url），从扫码启动参数解出 */
export type CodeSegment = string

export interface CodeRouteResult {
  /** self = 本品牌（继续验真领取）；other = 其他品牌（提示跳转） */
  action: 'self' | 'other'
  brandId: number
  brandName: string
}

export interface VerifyResult {
  code: string
  productId: number | null
  productName: string | null
  brandId: number
  brandName: string | null
  verifyTime: string
  canClaim: boolean
  claimBlockReason: string | null
  buyPoint: number
  /** 商城计算的领取积分（售价 × 类别/默认倍率）；null = 无法计算，回退展示 buyPoint */
  mallBuyPoints: number | null
  currentDealerName: string | null
  batchNo: string | null
  inspectionReports: string[]
}

export interface ClaimOutcome {
  status: 'POSTED' | 'PENDING' | 'FAILED'
  claimRequestId?: string
  points?: number
  /** FAILED 时的原因码：CLAIMED_BY_OTHER / ALREADY_SOLD / EXPIRED / QUALITY_ISSUE / BRAND_MISMATCH_LOCAL 等 */
  reason?: string
}

/** 中台冲突码 → 用户可读文案 */
export const CLAIM_FAIL_TEXT: Record<string, string> = {
  CLAIMED_BY_OTHER: '该码已被其他会员领取',
  ALREADY_SOLD: '该码已被领取过',
  EXPIRED: '该码已过期',
  QUALITY_ISSUE: '该码因质量问题不可领取',
  BRAND_MISMATCH_LOCAL: '该码不属于本品牌',
  NOT_FOUND: '未找到领取记录',
}

/**
 * 从码链接原文解出密文段（/verify/ 之后的末段，陷阱清单 #10）。
 * 应用内 uni.scanCode 扫到的就是链接原文；非码链接返回 null。
 */
export function parseCodeFromUrl(url: string): CodeSegment | null {
  const marker = '/verify/'
  const idx = url.indexOf(marker)
  if (idx < 0) return null
  const segment = url.slice(idx + marker.length).trim()
  return segment.length > 0 ? segment : null
}

/**
 * 从扫码启动参数解出码段。
 * 微信「扫普通链接二维码」给的是 URLEncode 后的完整链接（options.q）。
 * 返回 null 表示参数里没有可识别的码链接。
 */
export function parseCodeFromLaunchOptions(
  options: Record<string, string | undefined> | undefined,
): CodeSegment | null {
  if (!options?.q) return null
  try {
    return parseCodeFromUrl(decodeURIComponent(options.q))
  } catch {
    return null
  }
}

export const itemcodeApi = {
  /** 品牌路由（匿名） */
  route(code: CodeSegment) {
    return http.get<CodeRouteResult>(
      `${API_ENDPOINTS.itemcodeRoute}?code=${encodeURIComponent(code)}`,
    )
  },

  /** 验真（匿名；中台写验真流水） */
  verify(code: CodeSegment) {
    return http.post<VerifyResult>(API_ENDPOINTS.itemcodeVerify, { code })
  },

  /** 领取（需登录 + 已授权手机号） */
  claim(code: CodeSegment) {
    return http.post<ClaimOutcome>(API_ENDPOINTS.itemcodeClaim, { code })
  },

  /** 领取结果轮询（PENDING 时「稍后到账」用） */
  claimOutcome(claimRequestId: string) {
    return http.get<ClaimOutcome>(
      `${API_ENDPOINTS.itemcodeClaimOutcome}?claimRequestId=${encodeURIComponent(claimRequestId)}`,
    )
  },
}
