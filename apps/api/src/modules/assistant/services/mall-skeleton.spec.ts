import { describe, expect, it } from 'vitest';
import { buildMallSkeleton } from './mall-skeleton';

const base = {
  sessionState: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 0,
  productsText: '- 测试商品 ¥100',
};

describe('buildMallSkeleton', () => {
  it('无记忆段时不含记忆卡标题（向后兼容）', () => {
    const prompt = buildMallSkeleton(base);
    expect(prompt).not.toContain('客户记忆卡');
  });

  it('注入记忆段时渲染自述小节与禁忌守卫（镜像 KF 格式）', () => {
    const prompt = buildMallSkeleton({
      ...base,
      memorySection: '### 客户自述（用户在小程序主动填写，置信最高）\n- 偏好：补水面膜',
    });
    expect(prompt).toContain('## 客户记忆卡');
    expect(prompt).toContain('### 客户自述');
    expect(prompt).toContain('补水面膜');
    expect(prompt).toContain('「禁忌」类必须严格遵守');
  });

  it('记忆段位于商品上下文之后、会话状态之前', () => {
    const prompt = buildMallSkeleton({
      ...base,
      productSection: '商品A',
      memorySection: '自述内容',
    });
    const atProduct = prompt.indexOf('用户当前浏览的商品');
    const atMemory = prompt.indexOf('客户记忆卡');
    const atState = prompt.indexOf('## 当前会话状态');
    expect(atProduct).toBeGreaterThan(-1);
    expect(atMemory).toBeGreaterThan(atProduct);
    expect(atState).toBeGreaterThan(atMemory);
  });
});
