/**
 * 企微侧边栏小程序卡片封面解析
 *
 * ww.sendChatMessage 的 miniprogram.imgUrl 必须是企微客户端可加载的网络图片
 * （官方要求带 http/https 协议头），任何一项不满足整卡报 invalid miniprogram info。
 * DB 存量可能为空或开发机地址（如 seed mock 的 http://localhost:...），
 * 统一回落到 uploads/images/ 下的默认封面（与 KF 发卡同一资产，
 * 生产替换该文件即可换封面，无需改代码）。
 */

const DEFAULT_CARD_COVER_PATH = '/images/default-card-cover.png';

/** 非 http(s) 外链或开发机地址视为不可用，回落默认封面 */
export function resolveWecomCardImgUrl(
  coverImage: string | null | undefined,
  serverUrl: string,
): string {
  if (
    coverImage &&
    /^https?:\/\//.test(coverImage) &&
    !/\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(coverImage)
  ) {
    return coverImage;
  }
  return `${serverUrl.replace(/\/+$/, '')}${DEFAULT_CARD_COVER_PATH}`;
}
