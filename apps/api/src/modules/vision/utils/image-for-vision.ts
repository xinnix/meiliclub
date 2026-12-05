import sharp from 'sharp';

/** 送进 VLM 的图片统一规格：长边 ≤1600、JPEG、按 EXIF 自动转正、透明底压白 */
export const VISION_IMAGE_MAX_SIDE = 1600;
const VISION_JPEG_QUALITY = 82;

export interface NormalizedImage {
  buffer: Buffer;
  bytes: number;
  width: number;
  height: number;
}

/**
 * 手机原图常有 3000-4000px、3-10MB：先压到长边 1600 再送模型。
 * 输入 token 由分辨率决定（开颜 spike 实测 1024px 长边约 1.1k token），过大只增成本不增准确率。
 */
export async function normalizeImageForVision(input: Buffer): Promise<NormalizedImage> {
  const { data, info } = await sharp(input, { failOn: 'error', limitInputPixels: 80_000_000 })
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({
      width: VISION_IMAGE_MAX_SIDE,
      height: VISION_IMAGE_MAX_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: VISION_JPEG_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return { buffer: data, bytes: info.size, width: info.width, height: info.height };
}

export function toJpegDataUri(buffer: Buffer): string {
  return `data:image/jpeg;base64,${buffer.toString('base64')}`;
}
