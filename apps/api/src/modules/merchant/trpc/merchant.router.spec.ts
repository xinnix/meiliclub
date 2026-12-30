import { describe, expect, it, vi } from 'vitest';
import { merchantRouter } from './merchant.router';
import { setMerchantService } from '../../../trpc/trpc';

function createCaller(
  serviceOverrides: Record<string, any> = {},
  permissions: string[] = ['merchant:read'],
) {
  const service: any = {
    adminGetDealerOwnerMerchant: vi.fn(async () => null),
    ...serviceOverrides,
  };
  setMerchantService(service);
  const caller = merchantRouter.createCaller({
    user: { id: 'admin1', permissions, roles: [] },
  } as any);
  return { caller: caller as any, service };
}

const MERCHANT_VIEW = {
  id: 'm-1',
  ownerType: 'DEALER',
  merchantShortname: '厦门经销',
  merchantFullName: '厦门经销商有限公司',
  subMchid: '1900000901',
  applyState: 'FINISH',
  signState: 'SIGNED',
  profitSharingStatus: 'NONE',
  brandStoreJoined: false,
  isDirectOperated: false,
  bindSource: 'MANUAL_BIND',
  updatedAt: new Date('2026-12-20T02:00:00.000Z'),
};

describe('merchant.ownerMerchant', () => {
  it('透传 dealerExternalId 并返回经销商及其商户视图', async () => {
    const result = { dealerId: 'dealer-1', merchant: MERCHANT_VIEW };
    const { caller, service } = createCaller({
      adminGetDealerOwnerMerchant: vi.fn(async () => result),
    });

    await expect(
      caller.ownerMerchant({ ownerType: 'DEALER', dealerExternalId: 501 }),
    ).resolves.toEqual(result);
    expect(service.adminGetDealerOwnerMerchant).toHaveBeenCalledWith(501);
  });

  it('本地无该经销商时返回 null', async () => {
    const { caller } = createCaller();

    await expect(
      caller.ownerMerchant({ ownerType: 'DEALER', dealerExternalId: 999 }),
    ).resolves.toBeNull();
  });

  it('缺少 merchant:read 权限时拒绝', async () => {
    const { caller } = createCaller({}, []);

    await expect(
      caller.ownerMerchant({ ownerType: 'DEALER', dealerExternalId: 501 }),
    ).rejects.toThrowError(/Missing permission: merchant:read/);
  });

  it('非法入参被 zod 拒绝（ownerType 仅支持 DEALER，dealerExternalId 须为整数）', async () => {
    const { caller, service } = createCaller();

    await expect(
      caller.ownerMerchant({ ownerType: 'STORE', dealerExternalId: 501 }),
    ).rejects.toThrowError();
    await expect(
      caller.ownerMerchant({ ownerType: 'DEALER', dealerExternalId: 1.5 }),
    ).rejects.toThrowError();
    expect(service.adminGetDealerOwnerMerchant).not.toHaveBeenCalled();
  });
});
