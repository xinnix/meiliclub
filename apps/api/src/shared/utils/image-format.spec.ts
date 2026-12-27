import { describe, expect, it } from 'vitest';
import { detectImageFormat, detectWebImageFormat } from './image-format';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('detectImageFormat', () => {
  it('识别 PNG 魔数', () => {
    expect(detectImageFormat(PNG)).toBe('png');
  });

  it('识别 JPEG 魔数', () => {
    expect(detectImageFormat(JPEG)).toBe('jpeg');
  });

  it('webp / gif / HTML / JSON / 空 buffer / 短 buffer 均返回 unknown', () => {
    const webp = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary');
    const gif = Buffer.from('GIF89a', 'ascii');
    const html = Buffer.from('<!DOCTYPE html><html>', 'utf8');
    const json = Buffer.from('{"errcode":0}', 'utf8');
    expect(detectImageFormat(webp)).toBe('unknown');
    expect(detectImageFormat(gif)).toBe('unknown');
    expect(detectImageFormat(html)).toBe('unknown');
    expect(detectImageFormat(json)).toBe('unknown');
    expect(detectImageFormat(Buffer.alloc(0))).toBe('unknown');
    expect(detectImageFormat(Buffer.from([0xff, 0xd8]))).toBe('unknown');
    expect(detectImageFormat(null)).toBe('unknown');
  });
});

describe('detectWebImageFormat（发票图片上传：额外支持 WEBP）', () => {
  const WEBP = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary');

  it('识别 PNG / JPEG / WEBP 魔数', () => {
    expect(detectWebImageFormat(PNG)).toBe('png');
    expect(detectWebImageFormat(JPEG)).toBe('jpeg');
    expect(detectWebImageFormat(WEBP)).toBe('webp');
  });

  it('伪造后缀（HTML / JSON / GIF / RIFF 非 WEBP / 空）返回 unknown', () => {
    const riffWave = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'binary');
    expect(detectWebImageFormat(Buffer.from('<!DOCTYPE html>', 'utf8'))).toBe('unknown');
    expect(detectWebImageFormat(Buffer.from('{"errcode":0}', 'utf8'))).toBe('unknown');
    expect(detectWebImageFormat(Buffer.from('GIF89a', 'ascii'))).toBe('unknown');
    expect(detectWebImageFormat(riffWave)).toBe('unknown');
    expect(detectWebImageFormat(Buffer.alloc(0))).toBe('unknown');
    expect(detectWebImageFormat(Buffer.from('RIFF', 'binary'))).toBe('unknown');
  });
});
