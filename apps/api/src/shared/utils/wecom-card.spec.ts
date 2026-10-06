import { describe, expect, it } from 'vitest';
import { getDefaultCardCoverUrl } from './wecom-card';

describe('getDefaultCardCoverUrl', () => {
  it('返回默认封面绝对地址', () => {
    expect(getDefaultCardCoverUrl('https://wesale.example.cn')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
  });

  it('serverUrl 尾部斜杠被归一', () => {
    expect(getDefaultCardCoverUrl('https://wesale.example.cn/')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
    expect(getDefaultCardCoverUrl('https://wesale.example.cn//')).toBe(
      'https://wesale.example.cn/images/default-card-cover.png',
    );
  });
});
