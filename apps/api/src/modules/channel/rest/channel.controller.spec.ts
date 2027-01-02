import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelController } from './channel.controller';

/** controller zod：拒绝未声明字段 / 坐标必须成对 / 数字收敛 */
function createCtx() {
  const channelService = {
    listStores: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20 })),
  };
  const bindingService = {
    getMine: vi.fn(async () => ({ binding: null, remainingRebinds: 2 })),
    rebind: vi.fn(async () => ({ binding: null, remainingRebinds: 1 })),
    ackSwitchNotice: vi.fn(async () => ({ acknowledged: true })),
  };
  const storeCouponClaimService = {
    listClaimableTemplates: vi.fn(async () => []),
    claim: vi.fn(async () => ({ coupon: null, order: null })),
  };
  const controller = new ChannelController(
    channelService as any,
    bindingService as any,
    storeCouponClaimService as any,
  );
  return { controller, channelService, bindingService, storeCouponClaimService };
}

describe('ChannelController 入参校验', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('门店查询：query 字符串转数字并透传', async () => {
    await ctx.controller.listStores({
      lat: '30.5',
      lng: '120.25',
      q: ' 滨江 ',
      page: '2',
      pageSize: '10',
    });

    expect(ctx.channelService.listStores).toHaveBeenCalledWith({
      lat: 30.5,
      lng: 120.25,
      q: '滨江',
      page: 2,
      pageSize: 10,
    });
  });

  it('门店查询：lat/lng 只传一个 → 400', () => {
    expect(() => ctx.controller.listStores({ lat: '30.5' })).toThrow(BadRequestException);
    expect(ctx.channelService.listStores).not.toHaveBeenCalled();
  });

  it('门店查询：未声明字段 → 400（拒绝静默忽略）', () => {
    expect(() => ctx.controller.listStores({ lat: '30.5', lng: '120.25', storeId: 's1' })).toThrow(
      BadRequestException,
    );
  });

  it('门店查询：纬度越界 → 400', () => {
    expect(() => ctx.controller.listStores({ lat: '91', lng: '120' })).toThrow(BadRequestException);
  });

  it('门店查询：空坐标串 → 400（不被 coerce 成 0）', () => {
    expect(() => ctx.controller.listStores({ lat: '', lng: '' })).toThrow(BadRequestException);
  });

  it('换绑：合法 body 透传 userId/storeId', async () => {
    await ctx.controller.rebind('u1', { storeId: 's1' });

    expect(ctx.bindingService.rebind).toHaveBeenCalledWith('u1', 's1');
  });

  it('换绑：未声明字段/空 storeId → 400', () => {
    expect(() => ctx.controller.rebind('u1', { storeId: 's1', force: true })).toThrow(
      BadRequestException,
    );
    expect(() => ctx.controller.rebind('u1', { storeId: '' })).toThrow(BadRequestException);
    expect(ctx.bindingService.rebind).not.toHaveBeenCalled();
  });

  it('我的绑定：按当前用户查询', async () => {
    await ctx.controller.getBinding('u1');

    expect(ctx.bindingService.getMine).toHaveBeenCalledWith('u1');
  });

  it('跨店切换提示 ack：按当前用户清空待提示状态', async () => {
    const res = await ctx.controller.ackSwitchNotice('u1');

    expect(ctx.bindingService.ackSwitchNotice).toHaveBeenCalledWith('u1');
    expect(res).toEqual({ acknowledged: true });
  });

  it('到店券可领列表：不带参按当前用户过滤，透传 undefined', async () => {
    await ctx.controller.listClaimableCouponTemplates('u1', {});

    expect(ctx.storeCouponClaimService.listClaimableTemplates).toHaveBeenCalledWith(
      'u1',
      undefined,
    );
  });

  it('到店券可领列表：带 serviceItemId 按到店项目预选', async () => {
    await ctx.controller.listClaimableCouponTemplates('u1', { serviceItemId: ' si1 ' });

    expect(ctx.storeCouponClaimService.listClaimableTemplates).toHaveBeenCalledWith('u1', 'si1');
  });

  it('到店券可领列表：空 serviceItemId / 未声明字段 → 400', () => {
    expect(() => ctx.controller.listClaimableCouponTemplates('u1', { serviceItemId: '' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      ctx.controller.listClaimableCouponTemplates('u1', { serviceItemId: 'si1', kind: 'REDEEM' }),
    ).toThrow(BadRequestException);
    expect(ctx.storeCouponClaimService.listClaimableTemplates).not.toHaveBeenCalled();
  });

  it('领取到店券：合法 body 透传 userId/templateId/storeId', async () => {
    await ctx.controller.claimCoupon('u1', { templateId: 't1', storeId: 's1' });

    expect(ctx.storeCouponClaimService.claim).toHaveBeenCalledWith('u1', {
      templateId: 't1',
      storeId: 's1',
    });
  });

  it('领取到店券：未声明字段/空值 → 400', () => {
    expect(() =>
      ctx.controller.claimCoupon('u1', { templateId: 't1', storeId: 's1', extra: 1 }),
    ).toThrow(BadRequestException);
    expect(() => ctx.controller.claimCoupon('u1', { templateId: '', storeId: 's1' })).toThrow(
      BadRequestException,
    );
    expect(ctx.storeCouponClaimService.claim).not.toHaveBeenCalled();
  });
});
