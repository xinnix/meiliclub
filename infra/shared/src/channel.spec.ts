import { describe, expect, it } from 'vitest';
import { ChannelCouponTemplateListQuerySchema } from './channel.js';
import { EVENT_CATALOG } from './event-catalog.js';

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

describe('跨店随美容师切换事件契约', () => {
  it('channel.beautician_bound 接受 storeSwitched / previousStoreId', () => {
    const result = EVENT_CATALOG['channel.beautician_bound'].payloadSchema.safeParse({
      bindingId: 'b-new',
      storeStaffId: 'st1',
      employeeId: 'e1',
      storeId: 's1',
      source: 'WECOM_ADD',
      previousStoreId: 's-old',
      previousStoreStaffId: 'st-old',
      storeSwitched: true,
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      storeSwitched: true,
      previousStoreId: 's-old',
      previousStoreStaffId: 'st-old',
    });
  });

  it('channel.beautician_switch_skipped 已登记且校验审计载荷', () => {
    const def = EVENT_CATALOG['channel.beautician_switch_skipped'];
    expect(def).toBeDefined();
    expect(def.source).toBe('wecom');
    const result = def.payloadSchema.safeParse({
      reason: 'REBIND_LIMIT_EXCEEDED',
      contactId: 'c1',
      externalUserId: 'woExt1',
      previousStoreId: 's-old',
      previousStoreStaffId: 'st-old',
      attemptedStoreId: 's1',
      attemptedStoreStaffId: 'st1',
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ reason: 'REBIND_LIMIT_EXCEEDED' });
    expect(def.payloadSchema.safeParse({ reason: 'OTHER' }).success).toBe(false);
  });
});
