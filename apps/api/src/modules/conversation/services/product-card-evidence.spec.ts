import { describe, expect, it } from 'vitest';
import { hasProductCardEvidence } from './product-card-evidence';

/**
 * 产品卡「客户消息证据」校验（纯函数）：
 * - 全名/slug 原样命中 → 有证据
 * - 口语化简称（商品名任一连续 2 字片段）→ 有证据（放行侧：不拦跨品类以外的合理指名）
 * - 客户消息与商品无词汇交集（LLM 替客户选品）→ 无证据 → 落回生成
 * - 只认用户消息：AI 推荐语里出现的商品名不算证据
 */

const P = { name: '修护面霜', slug: 'repair-cream' };

describe('hasProductCardEvidence', () => {
  it('客户消息含商品全名 → true', () => {
    expect(hasProductCardEvidence(P, [{ role: 'user', content: '我要买修护面霜' }])).toBe(true);
  });

  it('客户消息含 slug → true', () => {
    expect(hasProductCardEvidence(P, [{ role: 'user', content: 'repair-cream 怎么下单' }])).toBe(
      true,
    );
  });

  it('口语化简称命中商品名 2 字片段 → true（修护霜 ⊃ 修护）', () => {
    expect(hasProductCardEvidence(P, [{ role: 'user', content: '修护霜怎么买' }])).toBe(true);
  });

  it('跨品类错选无任何词汇交集 → false（面霜消息 vs 精华液商品）', () => {
    expect(
      hasProductCardEvidence({ name: '烟酰胺精华液', slug: 'niacinamide-serum' }, [
        { role: 'user', content: '面霜怎么卖' },
      ]),
    ).toBe(false);
  });

  it('只看用户消息：AI 推荐语提及商品名不算证据 → false', () => {
    expect(
      hasProductCardEvidence(P, [
        { role: 'assistant', content: '我们的修护面霜很适合你' },
        { role: 'user', content: '好的，多少钱' },
      ]),
    ).toBe(false);
  });

  it('消息窗口为空/全空白 → false', () => {
    expect(hasProductCardEvidence(P, [])).toBe(false);
    expect(hasProductCardEvidence(P, [{ role: 'user', content: '   ' }])).toBe(false);
  });

  it('匹配忽略大小写与空白/连字符差异（repair cream ≈ repair-cream）', () => {
    expect(hasProductCardEvidence(P, [{ role: 'user', content: 'Repair Cream 这个多少钱' }])).toBe(
      true,
    );
  });
});
