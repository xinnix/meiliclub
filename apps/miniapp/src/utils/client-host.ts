/**
 * 当前小程序/H5 宿主环境标识（后端据此决定是否允许微信小程序「联系我」插件投递）
 */
export function getClientHost(): string {
  // #ifdef MP-WEIXIN
  return 'mp-weixin'
  // #endif
  // #ifdef MP-ALIPAY
  return 'mp-alipay'
  // #endif
  // #ifdef H5
  return 'h5'
  // #endif

  return 'unknown'
}
