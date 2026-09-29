import { describe, expect, it } from 'vitest';
import { resolveWecomCardImgUrl } from './wecom-card';

describe('resolveWecomCardImgUrl', () => {
  it('公网外链原样保留', () => {
    expect(
      resolveWecomCardImgUrl('https://cdn.example.com/cover.jpg', 'https://wesale.example.cn'),
    ).toBe('https://cdn.example.com/cover.jpg');
  });

  it('空值/相对路径/开发机地址回落默认封面', () => {
    expect(resolveWecomCardImgUrl('', 'https://wesale.example.cn')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
    expect(resolveWecomCardImgUrl(null, 'https://wesale.example.cn')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
    expect(resolveWecomCardImgUrl('mock/products/p01.jpg', 'https://wesale.example.cn')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
    expect(
      resolveWecomCardImgUrl(
        'http://localhost:3000/mock/products/p01.jpg',
        'https://wesale.example.cn',
      ),
    ).toBe('https://wesale.example.cn/images/default-card-cover.png');
    expect(resolveWecomCardImgUrl('http://127.0.0.1:3000/x.jpg', 'https://wesale.example.cn')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
  });

  it('serverUrl 尾部斜杠被归一', () => {
    expect(resolveWecomCardImgUrl(null, 'https://wesale.example.cn/')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
  });
});
