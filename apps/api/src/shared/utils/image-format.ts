/**
 * 图片字节魔数识别（无依赖）。
 * 企微 media/upload?type=image 只接受合法 JPG/PNG；webp/gif/HTML 兜底页等字节都会报 40123，
 * 故上传前按真实字节判定格式，不信任 URL 后缀或 Content-Type。
 */
export type ImageFormat = 'png' | 'jpeg' | 'unknown';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

export function detectImageFormat(buffer: Buffer | Uint8Array | null | undefined): ImageFormat {
  if (!buffer || buffer.length < 3) return 'unknown';
  if (buffer.length >= PNG_MAGIC.length && PNG_MAGIC.every((b, i) => buffer[i] === b)) {
    return 'png';
  }
  if (JPEG_MAGIC.every((b, i) => buffer[i] === b)) return 'jpeg';
  return 'unknown';
}

/**
 * 员工端上传图片魔数识别（发票图片：JPG/PNG/WEBP）。
 * 与 detectImageFormat 分离以保持企微图片转传口径（仅 PNG/JPEG）不变。
 */
export type WebImageFormat = 'png' | 'jpeg' | 'webp' | 'unknown';

const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46]; // RIFF
const WEBP_TAG = [0x57, 0x45, 0x42, 0x50]; // WEBP (offset 8)

export function detectWebImageFormat(
  buffer: Buffer | Uint8Array | null | undefined,
): WebImageFormat {
  const base = detectImageFormat(buffer);
  if (base !== 'unknown') return base;
  if (
    buffer &&
    buffer.length >= 12 &&
    WEBP_RIFF.every((b, i) => buffer[i] === b) &&
    WEBP_TAG.every((b, i) => buffer[i + 8] === b)
  ) {
    return 'webp';
  }
  return 'unknown';
}
