import { describe, expect, it } from 'vitest';
import { ChannelCouponTemplateListQuerySchema } from './channel.js';

/** 报告入口预选券的 query 契约：可选 serviceItemId、strict 拒绝未知字段与空串 */
describe('ChannelCouponTemplateListQuerySchema', () => {
  it('无参：默认列表', () => {
    expect(ChannelCouponTemplateListQuerySchema.parse({})).toEqual({});
  });

  it('带参：trim 后透传服务项目 id', () => {
    expect(ChannelCouponTemplateListQuerySchema.parse({ serviceItemId: ' si1 ' })).toEqual({
      serviceItemId: 'si1',
    });
  });

  it('空串 / 未声明字段 → 拒绝（不静默回落）', () => {
    expect(ChannelCouponTemplateListQuerySchema.safeParse({ serviceItemId: '' }).success).toBe(
      false,
    );
    expect(
      ChannelCouponTemplateListQuerySchema.safeParse({ serviceItemId: 'si1', kind: 'REDEEM' })
        .success,
    ).toBe(false);
  });
});
