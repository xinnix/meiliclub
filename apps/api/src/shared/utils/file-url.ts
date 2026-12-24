/**
 * 图片/文件 URL 出口拼装 + 入口规范化
 *
 * 约定：数据库中图片字段存相对路径（如 `images/merchant_gallery/xxx.jpg`），
 * 协议出口（tRPC / REST）统一拼装 SERVER_URL 返回完整 URL，
 * 写入入口统一剥离域名，保证 DB 不落绝对地址。
 *
 * 幂等性：存量绝对 URL / 外部 URL（企微 CDN、活码）在拼装与剥离时均原样放行，
 * 新旧数据混存期间行为正确。
 *
 * 统一处理点：
 * - 写入剥离：prisma/extensions/file-url.ts（tRPC 走 extended client）
 * - 出口拼装：trpc.ts 出口中间件 + core/interceptors/transform.interceptor.ts（REST）
 */

import type { SettingsService } from '../../modules/settings/settings.service';

/** 命中即处理的字段白名单（按 key 名递归匹配） */
export const FILE_URL_FIELDS = new Set([
  'coverImage',
  'images',
  'image', // 门店图（Store.image）
  'avatar',
  'avatarUrl',
  'icon',
  'giftCoverImage', // order.metadata 里的礼品封面快照
  'imgUrl', // 侧边栏发企微小程序卡片的图片
  'assetUrl', // ContentAsset 素材地址（F10 P1）；刻意不叫 url（过于通用，见下）
  'previewAssetUrl', // ContentStyleTemplate 风格模板预览图（F10 增强）；同 assetUrl 命名口径
  'imageAssetUrl', // Campaign content IMAGE 素材（F11 计划群发；Json 字段内部，深遍历覆盖）
  'picAssetUrl', // Campaign content LINK/MINIPROGRAM 封面（F11）；同 assetUrl 命名口径
  'mediaAssetUrl', // KF 入站媒体转存地址（媒体管线 L2；admin 会话页回放/侧边栏展示）
]);

// 明确不处理：content（富文本内嵌图，暂缓）、qrUrl（企微活码外部 URL）、
// url / callbackUrl（过于通用，且上传接口本就返回完整 URL）

/**
 * SERVER_URL 解析器（模块级注册，避免 prisma.service ↔ settings.service 循环导入）
 * main.ts 启动时接线：setServerUrlResolver(() => app.get(SettingsService).get('SERVER_URL'))
 */
let serverUrlResolver: (() => string) | null = null;

export function setServerUrlResolver(resolver: () => string): void {
  serverUrlResolver = resolver;
}

/**
 * 解析拼装基地址（SERVER_URL，去尾部斜杠）
 * 优先显式传入的 settings，否则用注册的 resolver，最后兜底 localhost
 */
export function resolveServerUrl(settings?: SettingsService | null): string {
  const raw = settings?.get('SERVER_URL') ?? serverUrlResolver?.() ?? 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

/** 完整 URL → 相对路径（非本域 URL 原样返回） */
export function stripFileUrl(value: string, serverUrl: string): string {
  if (!value) return value;
  const prefix = `${serverUrl}/`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** 相对路径 → 完整 URL（绝对 URL 原样返回） */
export function assembleFileUrl(value: string, serverUrl: string): string {
  if (!value) return value;
  if (/^https?:\/\//.test(value)) return value;
  return `${serverUrl}/${value}`;
}

/**
 * 深遍历并就地拼装白名单字段的 URL（tRPC 出口 / REST 拦截器用）
 * 只递归普通对象与数组，Date 等实例原样保留
 */
export function assembleFileUrlsDeep<T>(data: T, serverUrl: string): T {
  walkFileUrls(data, serverUrl, assembleFileUrl);
  return data;
}

/**
 * 深遍历并就地剥离白名单字段的域名（写入入口用）
 */
export function stripFileUrlsDeep<T>(data: T, serverUrl: string): T {
  walkFileUrls(data, serverUrl, stripFileUrl);
  return data;
}

function walkFileUrls(
  node: unknown,
  serverUrl: string,
  transform: (value: string, serverUrl: string) => string,
): void {
  if (Array.isArray(node)) {
    for (const item of node) walkFileUrls(item, serverUrl, transform);
    return;
  }
  if (!isPlainObject(node)) return;

  const obj = node as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (FILE_URL_FIELDS.has(key)) {
      if (typeof value === 'string') {
        obj[key] = transform(value, serverUrl);
      } else if (Array.isArray(value)) {
        obj[key] = value.map((v) => (typeof v === 'string' ? transform(v, serverUrl) : v));
      }
    } else {
      walkFileUrls(value, serverUrl, transform);
    }
  }
}

function isPlainObject(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
