import { describe, expect, it } from 'vitest';
import { getDefaultCardCoverUrl, resolveCardCoverUrl } from './wecom-card';

const PUBLIC = 'https://meiliclub.example.cn';

describe('getDefaultCardCoverUrl', () => {
  it('返回默认封面绝对地址', () => {
    expect(getDefaultCardCoverUrl(PUBLIC)).toBe(
      'https://meiliclub.example.cn/images/default-card-cover.png',
    );
  });

  it('serverUrl 尾部斜杠被归一', () => {
    expect(getDefaultCardCoverUrl('https://meiliclub.example.cn/')).toBe(
      'https://meiliclub.example.cn/images/default-card-cover.png',
    );
    expect(getDefaultCardCoverUrl('https://meiliclub.example.cn//')).toBe(
      'https://meiliclub.example.cn/images/default-card-cover.png',
    );
  });
});

describe('resolveCardCoverUrl', () => {
  it('公网主图绝对 URL → 原样使用', () => {
    expect(resolveCardCoverUrl('https://meiliclub.example.cn/images/a.jpg', PUBLIC)).toBe(
      'https://meiliclub.example.cn/images/a.jpg',
    );
  });

  it('相对路径 → 按 serverUrl 拼装', () => {
    expect(resolveCardCoverUrl('images/merchant_gallery/a.jpg', PUBLIC)).toBe(
      'https://meiliclub.example.cn/images/merchant_gallery/a.jpg',
    );
  });

  it('localhost 存量地址 → 回落默认封面（企微客户端加载必失败）', () => {
    expect(resolveCardCoverUrl('http://localhost:3000/mock/products/p01.jpg', PUBLIC)).toBe(
      'https://meiliclub.example.cn/images/default-card-cover.png',
    );
  });

  it('相对路径 + localhost serverUrl（dev 环境）→ 回落默认封面', () => {
    expect(resolveCardCoverUrl('images/a.jpg', 'http://localhost:3000')).toBe(
      'http://localhost:3000/images/default-card-cover.png',
    );
  });

  it('无图（null/空串）→ 默认封面', () => {
    expect(resolveCardCoverUrl(null, PUBLIC)).toBe(`${PUBLIC}/images/default-card-cover.png`);
    expect(resolveCardCoverUrl('', PUBLIC)).toBe(`${PUBLIC}/images/default-card-cover.png`);
  });
});
