import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { VISION_IMAGE_MAX_SIDE, normalizeImageForVision, toJpegDataUri } from './image-for-vision';

describe('image-for-vision（送模型前的图片规格化）', () => {
  it('大图压到长边 1600、输出 JPEG、保持比例、不放大', async () => {
    const big = await sharp({
      create: { width: 3200, height: 2000, channels: 3, background: '#c4737e' },
    })
      .png()
      .toBuffer();
    const out = await normalizeImageForVision(big);
    expect(out.width).toBe(VISION_IMAGE_MAX_SIDE);
    expect(out.height).toBe(1000);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('jpeg');

    const small = await sharp({
      create: { width: 400, height: 300, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    const kept = await normalizeImageForVision(small);
    expect(kept).toMatchObject({ width: 400, height: 300 });
  });

  it('透明底压成白底；data URI 带正确的 MIME', async () => {
    const transparent = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const out = await normalizeImageForVision(transparent);
    const { data, info } = await sharp(out.buffer).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect(data[0]).toBeGreaterThan(250); // 左上角像素接近白色

    expect(toJpegDataUri(Buffer.from('ABC'))).toBe('data:image/jpeg;base64,QUJD');
  });

  it('非图片内容直接报错（不静默送模型）', async () => {
    await expect(normalizeImageForVision(Buffer.from('not an image'))).rejects.toThrow();
  });
});
