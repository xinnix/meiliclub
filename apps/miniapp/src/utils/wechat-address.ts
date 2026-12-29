/**
 * 微信收货地址（uni.chooseAddress / wx.chooseAddress）→ 地址表单映射。
 * 纯函数，不依赖 uni 运行时，便于单测覆盖。
 */

/** chooseAddress 成功回调的原始结构（字段全部可选，缺省按空串兜底） */
export interface WechatAddressRaw {
  userName?: string
  telNumber?: string
  provinceName?: string
  cityName?: string
  countyName?: string
  detailInfo?: string
}

/** 地址表单字段（与 MallAddress / edit.vue form 对齐，不含 isDefault） */
export interface AddressFormFields {
  receiver: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
}

/**
 * 微信返回的手机号归一：去空格，去掉 +86 / 0086 / 86 国际区号前缀。
 * 非手机号（座机）不强行改写，原样保留交由保存校验提示。
 */
export function normalizeWechatPhone(raw: string | null | undefined): string {
  const compact = String(raw ?? '').replace(/\s+/g, '')
  if (!compact) return ''
  return compact.replace(/^(\+86|0086|86)(?=1[3-9]\d{9}$)/, '')
}

/** 微信收货地址 → 地址表单字段 */
export function mapWechatAddress(raw: WechatAddressRaw | null | undefined): AddressFormFields {
  return {
    receiver: String(raw?.userName ?? '').trim(),
    phone: normalizeWechatPhone(raw?.telNumber),
    province: String(raw?.provinceName ?? '').trim(),
    city: String(raw?.cityName ?? '').trim(),
    district: String(raw?.countyName ?? '').trim(),
    detail: String(raw?.detailInfo ?? '').trim(),
  }
}
