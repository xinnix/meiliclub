import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { BeauticianGuideService } from './beautician-guide.service';

function createCtx() {
  const prisma: any = {
    order: { findFirst: vi.fn(async () => null) },
    channelBinding: { findFirst: vi.fn(async () => null) },
    storeStaff: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    store: { findFirst: vi.fn(async () => null) },
    user: { findUnique: vi.fn(async () => ({ unionid: 'u-union-1' })) },
    contact: { findMany: vi.fn(async () => []) },
    employee: { findUnique: vi.fn(async () => null) },
  };
  const settings: any = {
    get: vi.fn((key: string) => {
      if (key === 'WX_WORK_CORP_ID') return 'corp1';
      if (key === 'WX_WORK_SIDEBAR_SECRET') return 'sec1';
      return undefined;
    }),
  };
  const redis: any = {
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  };
  const advisorAssign: any = {
    ensureDeliveryForEmployee: vi.fn(async () => ({
      mode: 'QR' as const,
      qrUrl: 'https://wecom.qr/emp1.png',
      buttonText: '长按识别添加顾问',
    })),
  };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'tk1'),
    getExternalContact: vi.fn(async () => ({ follow_user: [] })),
  };
  const service = new BeauticianGuideService(prisma, settings, redis, advisorAssign, wecomApi);
  return { service, prisma, settings, redis, advisorAssign, wecomApi };
}

const staffWithEmployee = {
  id: 'st1',
  name: '小芬美容师',
  storeId: 's1',
  isActive: true,
  employee: {
    id: 'emp1',
    wecomUserid: 'wecom_emp1',
    avatar: 'images/emp1.jpg',
    title: '资深美容师',
    isActive: true,
  },
  store: {
    id: 's1',
    name: '滨江店',
    status: 'ACTIVE',
    deletedAt: null,
    liveCode: {
      id: 'lc1',
      name: '滨江店活码',
      qrUrl: 'https://wecom.qr/store1.png',
      status: 'ACTIVE',
    },
  },
};

describe('BeauticianGuideService.getOrderBeauticianGuide', () => {
  let ctx: ReturnType<typeof createCtx>;

  beforeEach(() => {
    ctx = createCtx();
    ctx.prisma.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS202612290001',
      attributionStoreId: 's1',
      storeExternalId: 101,
      beauticianExternalId: 301,
    });
    ctx.prisma.storeStaff.findFirst.mockResolvedValue(staffWithEmployee);
    ctx.prisma.store.findFirst.mockResolvedValue(staffWithEmployee.store);
  });

  it('订单不存在：抛 NotFoundException', async () => {
    ctx.prisma.order.findFirst.mockResolvedValue(null);
    await expect(ctx.service.getOrderBeauticianGuide('u1', 'NO_ORDER')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('层 1 命中（staffWecomAddedAt 非空 + 有效 Contact）：判定已加，不引导', async () => {
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2026-12-20T00:00:00Z'),
      store: staffWithEmployee.store,
      storeStaff: staffWithEmployee,
    });
    ctx.prisma.contact.findMany.mockResolvedValue([
      { id: 'c1', externalUserId: 'ext1', ownerEmployeeId: 'emp-other', metadata: null },
    ]);

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001', 'mp-weixin');

    expect(res).toMatchObject({ shouldGuide: false, alreadyAdded: true, targetType: null });
    expect(ctx.wecomApi.getExternalContact).not.toHaveBeenCalled();
    expect(ctx.advisorAssign.ensureDeliveryForEmployee).not.toHaveBeenCalled();
  });

  it('已删好友（metadata.lostExternalAt 非空）：不算有效好友，仍下发个人活码引导', async () => {
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2026-12-20T00:00:00Z'),
      store: staffWithEmployee.store,
      storeStaff: staffWithEmployee,
    });
    ctx.prisma.contact.findMany.mockResolvedValue([
      {
        id: 'c1',
        externalUserId: 'ext1',
        ownerEmployeeId: 'emp1',
        metadata: { lostExternalAt: '2026-12-25T00:00:00Z' },
      },
    ]);

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001', 'mp-weixin');

    expect(res).toMatchObject({
      shouldGuide: true,
      alreadyAdded: false,
      targetType: 'STAFF',
      storeName: '滨江店',
      staff: { id: 'st1', name: '小芬美容师', employeeId: 'emp1' },
      delivery: {
        mode: 'QR',
        qrUrl: 'https://wecom.qr/emp1.png',
        buttonText: '长按识别添加美容师',
      },
    });
  });

  it('层 2 命中（Contact.ownerEmployeeId === employee.id）：即使绑定来自继承也判已加', async () => {
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: null,
      store: staffWithEmployee.store,
      storeStaff: staffWithEmployee,
    });
    ctx.prisma.contact.findMany.mockResolvedValue([
      { id: 'c1', externalUserId: 'ext1', ownerEmployeeId: 'emp1', metadata: null },
    ]);

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001');

    expect(res).toMatchObject({ shouldGuide: false, alreadyAdded: true });
    expect(ctx.wecomApi.getExternalContact).not.toHaveBeenCalled();
  });

  it('层 3 命中（多员工好友：owner 为他人，企微 getExternalContact follow_user 含目标美容师）：判已加并缓存 60s', async () => {
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: null,
      store: staffWithEmployee.store,
      storeStaff: staffWithEmployee,
    });
    ctx.prisma.contact.findMany.mockResolvedValue([
      { id: 'c1', externalUserId: 'ext1', ownerEmployeeId: 'emp-other', metadata: null },
    ]);
    ctx.wecomApi.getExternalContact.mockResolvedValue({
      follow_user: [{ userid: 'wecom_other' }, { userid: 'wecom_emp1' }],
    });

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001');

    expect(res).toMatchObject({ shouldGuide: false, alreadyAdded: true });
    expect(ctx.wecomApi.getExternalContact).toHaveBeenCalledWith('tk1', 'ext1');
    expect(ctx.redis.set).toHaveBeenCalledWith(
      'wecom:ext_follow_users:ext1',
      JSON.stringify(['wecom_other', 'wecom_emp1']),
      60,
    );
  });

  it('层 3 企微 API 报错：降级按未加处理并下发美容师个人 PLUGIN 投递', async () => {
    ctx.prisma.contact.findMany.mockResolvedValue([
      { id: 'c1', externalUserId: 'ext1', ownerEmployeeId: 'emp-other', metadata: null },
    ]);
    ctx.wecomApi.getExternalContact.mockRejectedValue(new Error('wecom 84061'));
    ctx.advisorAssign.ensureDeliveryForEmployee.mockResolvedValue({
      mode: 'PLUGIN',
      configId: 'cfg_plugin_1',
      qrUrl: 'https://wecom.qr/emp1.png',
      buttonText: '添加专属顾问',
    });

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001', 'mp-weixin');

    expect(res).toMatchObject({
      shouldGuide: true,
      alreadyAdded: false,
      targetType: 'STAFF',
      delivery: {
        mode: 'PLUGIN',
        configId: 'cfg_plugin_1',
        qrUrl: 'https://wecom.qr/emp1.png',
        buttonText: '添加专属美容师',
      },
    });
  });

  it('二级兜底：美容师未配对 Employee 时降级门店 ACTIVE liveCode', async () => {
    ctx.prisma.storeStaff.findFirst.mockResolvedValue({
      ...staffWithEmployee,
      employee: null,
    });
    ctx.prisma.storeStaff.findMany.mockResolvedValue([]);

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001');

    expect(res).toMatchObject({
      shouldGuide: true,
      alreadyAdded: false,
      targetType: 'STORE',
      storeName: '滨江店',
      delivery: {
        mode: 'QR',
        qrUrl: 'https://wecom.qr/store1.png',
        buttonText: '加门店美容师',
      },
    });
  });

  it('三级兜底：个人码失败且门店无启用活码 → 隐藏（shouldGuide=false）', async () => {
    ctx.advisorAssign.ensureDeliveryForEmployee.mockResolvedValue(null);
    ctx.prisma.store.findFirst.mockResolvedValue({
      ...staffWithEmployee.store,
      liveCode: null,
    });

    const res = await ctx.service.getOrderBeauticianGuide('u1', 'WS202612290001');

    expect(res).toEqual({
      shouldGuide: false,
      alreadyAdded: false,
      targetType: null,
      storeName: '滨江店',
      staff: {
        id: 'st1',
        name: '小芬美容师',
        avatar: 'images/emp1.jpg',
        title: '资深美容师',
        employeeId: 'emp1',
      },
      delivery: null,
    });
  });

  it('enrichBindingForMine：分享继承待加企微时下发个人 staffDelivery', async () => {
    ctx.prisma.employee.findUnique.mockResolvedValue({
      id: 'emp1',
      wecomUserid: 'wecom_emp1',
      isActive: true,
    });
    const baseResult: any = {
      binding: {
        id: 'b1',
        storeId: 's1',
        storeStaffId: 'st1',
        staffWecomAdded: false,
        staffWecomAddedAt: null,
        staffDelivery: null,
        store: staffWithEmployee.store,
        storeStaff: {
          id: 'st1',
          name: '小芬美容师',
          phone: null,
          employeeId: 'emp1',
          avatar: 'images/emp1.jpg',
          title: '资深美容师',
        },
      },
      remainingRebinds: 2,
    };

    const enriched = await ctx.service.enrichBindingForMine('u1', baseResult, 'mp-weixin');

    expect(enriched.binding?.staffWecomAdded).toBe(false);
    expect(enriched.binding?.staffDelivery).toMatchObject({
      mode: 'QR',
      qrUrl: 'https://wecom.qr/emp1.png',
    });
  });
});
