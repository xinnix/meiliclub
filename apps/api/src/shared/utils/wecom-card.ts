/**
 * 企微侧边栏小程序卡片封面
 *
 * ww.sendChatMessage 的 miniprogram.imgUrl 必须是企微客户端可加载的网络图片
 * （官方要求带 http/https 协议头），任何一项不满足整卡报 invalid miniprogram info。
 *
 * 2026-10-06 拍板：商品 cover_image 多为开发机地址（seed mock 的 http://localhost:...），
 * 企微卡片一律用默认封面，不再读商品图。
 * 2026-10-10 修订：图片保存路径已修复（新数据为公网地址，相对路径按 SERVER_URL 拼装），
 * 产品卡片恢复优先用商品主图；不可公网加载的地址（localhost 系存量 mock）或无图商品
 * 仍回落默认封面（uploads/images/，生产替换该文件即可换兜底封面，无需改代码）。
 */

import { assembleFileUrl } from './file-url';

const DEFAULT_CARD_COVER_PATH = '/images/default-card-cover.png';

/** 企微客户端加载不到的主机（开发机地址发卡必失败，即 2026-10-06 拍板针对的形态） */
const NON_PUBLIC_HOST_RE = /^(localhost|127\.)/;

/** 默认封面绝对地址（serverUrl 尾部斜杠归一） */
export function getDefaultCardCoverUrl(serverUrl: string): string {
  return `${serverUrl.replace(/\/+$/, '')}${DEFAULT_CARD_COVER_PATH}`;
}

/**
 * 卡片封面解析：主图（cover_image，缺失时调用方可回退 images[0]）可公网加载则用主图，
 * 否则回落默认封面。相对路径按 serverUrl 拼装，绝对 URL 幂等放行（见 file-url.ts）。
 */
export function resolveCardCoverUrl(raw: string | null | undefined, serverUrl: string): string {
  const base = serverUrl.replace(/\/+$/, '');
  const url = raw ? assembleFileUrl(raw, base) : '';
  if (url && /^https?:\/\//.test(url)) {
    try {
      if (!NON_PUBLIC_HOST_RE.test(new URL(url).hostname)) return url;
    } catch {
      // 非 URL 形态 → 默认封面
    }
  }
  return getDefaultCardCoverUrl(base);
}
