/**
 * 企微侧边栏小程序卡片封面
 *
 * ww.sendChatMessage 的 miniprogram.imgUrl 必须是企微客户端可加载的网络图片
 * （官方要求带 http/https 协议头），任何一项不满足整卡报 invalid miniprogram info。
 * 商品 cover_image 多为开发机地址（如 seed mock 的 http://localhost:...），
 * 2026-10-06 拍板：企微卡片一律用默认封面（uploads/images/，与 KF 发卡同一资产，
 * 生产替换该文件即可换封面，无需改代码），不再读商品图。
 */

const DEFAULT_CARD_COVER_PATH = '/images/default-card-cover.png';

/** 默认封面绝对地址（serverUrl 尾部斜杠归一） */
export function getDefaultCardCoverUrl(serverUrl: string): string {
  return `${serverUrl.replace(/\/+$/, '')}${DEFAULT_CARD_COVER_PATH}`;
}
