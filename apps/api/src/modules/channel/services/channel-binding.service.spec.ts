import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { ChannelBindingService, CHANNEL_ERRORS } from './channel-binding.service';

/**
 * 绑定状态机不变量（方案 §3.1）：
 * - 同一顾客仅一条 ACTIVE（partial unique + P2002 收敛）
 * - 加好友只写美容师槽位，门店槽位不动（加谁绑谁，后加覆盖留审计）
 * - 换绑 12 个月最多 2 次；门店停用 → ENDED 且不占换绑次数
 */

function bindingView(overrides: Record<string, any> = {}) {
  return {
    id: 'b1',
    storeId: 's1',
    storeStaffId: 'st1',
    dealerExternalId: 9,
    source: 'STORE_CLAIM',
    status: 'ACTIVE',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    store: {
      id: 's1',
      name: '门店一',
      address: '地址一',
      phone: null,
      latitude: null,
      longitude: null,
      status: 'ACTIVE',
      deletedAt: null,
      liveCode: null,
    },
    storeStaff: {
      id: 'st1',
      name: '美容师甲',
      phone: '13800000001',
      employee: { avatar: 'images/employee/e1.jpg', title: '资深美容师' },
    },
    ...overrides,
  };
}

function createCtx() {
  const channelBinding = {
    findFirst: vi.fn(async () => null as any),
    findMany: vi.fn(async (_args?: any) => [] as any[]),
    create: vi.fn(async (args: any) => ({ id: 'b-new', ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    count: vi.fn(async () => 0),
  };
  const employee = { findUnique: vi.fn(async () => null as any) };
  const storeStaff = { findFirst: vi.fn(async () => null as any) };
  const contact = { findFirst: vi.fn(async () => null as any) };
  const store = { findUnique: vi.fn(async () => null as any) };
  const prisma: any = {
    channelBinding,
    employee,
    storeStaff,
    contact,
    store,
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const events = { emit: vi.fn(async () => ({})) };
  const service = new ChannelBindingService(prisma, events as any);
  return { service, prisma, channelBinding, employee, storeStaff, contact, store, events };
}

const activeCurrent = {
  id: 'b1',
  storeId: 's1',
  storeStaffId: 'st1',
  store: { id: 's1', status: 'ACTIVE', deletedAt: null },
};

describe('ChannelBindingService.getMine', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('无绑定：返回 null + 剩余 2 次', async () => {
    const result = await ctx.service.getMine('u1');

    expect(result.binding).toBeNull();
    expect(result.remainingRebinds).toBe(2);
  });

  it('已绑定：返回门店/美容师视图 + 剩余次数', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(bindingView());
    ctx.channelBinding.count.mockResolvedValue(1);

    const result = await ctx.service.getMine('u1');

    expect(result.binding).toMatchObject({
      id: 'b1',
      storeId: 's1',
      storeStaff: { id: 'st1' },
      store: { id: 's1', name: '门店一' },
    });
    // 不把内部校验字段（status/deletedAt）透出给小程序
    expect((result.binding as any).store.status).toBeUndefined();
    expect(result.remainingRebinds).toBe(1);
  });

  it('已配对美容师：avatar/title 透传配对 Employee；查询 include 员工展示字段', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(bindingView());
    ctx.channelBinding.count.mockResolvedValue(2);

    const result = await ctx.service.getMine('u1');

    expect(result.binding?.storeStaff).toMatchObject({
      id: 'st1',
      name: '美容师甲',
      phone: '13800000001',
      avatar: 'images/employee/e1.jpg',
      title: '资深美容师',
    });
    // employee 整体不透出，只透 avatar/title 两个展示字段
    expect((result.binding?.storeStaff as any).employee).toBeUndefined();
    // 查询必须带上 Employee 配对字段，否则头像/职务永远为空
    expect(ctx.channelBinding.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          storeStaff: expect.objectContaining({
            select: expect.objectContaining({
              employee: { select: { avatar: true, title: true } },
            }),
          }),
        }),
      }),
    );
  });

  it('美容师未配对 Employee：avatar/title 为 null', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(
      bindingView({
        storeStaff: { id: 'st1', name: '美容师甲', phone: '13800000001', employee: null },
      }),
    );

    const result = await ctx.service.getMine('u1');

    expect(result.binding?.storeStaff).toMatchObject({
      id: 'st1',
      avatar: null,
      title: null,
    });
  });

  it('绑定无美容师（只绑了门店）：storeStaff 为 null', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(bindingView({ storeStaff: null }));
    ctx.channelBinding.count.mockResolvedValue(2);

    const result = await ctx.service.getMine('u1');

    expect(result.binding?.storeStaff).toBeNull();
  });

  it('门店已停用：惰性置 ENDED 并返回无绑定', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(
      bindingView({
        store: {
          id: 's1',
          name: '门店一',
          address: '地址一',
          phone: null,
          latitude: null,
          longitude: null,
          status: 'INACTIVE',
          deletedAt: null,
          liveCode: null,
        },
      }),
    );

    const result = await ctx.service.getMine('u1');

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    expect(result.binding).toBeNull();
  });
});

describe('ChannelBindingService.rebind', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('换绑成功：旧行 REPLACED + replacedById 审计链，新行继承美容师', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(activeCurrent)
      .mockResolvedValueOnce(bindingView({ id: 'b-new', storeId: 's2' }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });

    const result = await ctx.service.rebind('u1', 's2');

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE' },
      data: { status: 'REPLACED' },
    });
    const createData = ctx.channelBinding.create.mock.calls[0][0].data;
    expect(createData).toMatchObject({
      userId: 'u1',
      storeId: 's2',
      storeStaffId: 'st1', // 换店不清除美容师
      dealerExternalId: 7,
      source: 'STORE_CLAIM',
      status: 'ACTIVE',
    });
    expect(ctx.channelBinding.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { replacedById: 'b-new' },
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.store_bound',
        userId: 'u1',
        payload: expect.objectContaining({
          storeId: 's2',
          previousBindingId: 'b1',
          source: 'STORE_CLAIM',
        }),
      }),
    );
    expect(result.binding).toMatchObject({ id: 'b-new', storeId: 's2' });
  });

  it('12 个月内已换绑 2 次：拒绝且不写库', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(activeCurrent);
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });
    ctx.channelBinding.count.mockResolvedValue(2);

    await expect(ctx.service.rebind('u1', 's2')).rejects.toMatchObject({
      errorCode: CHANNEL_ERRORS.REBIND_LIMIT,
    });
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('同一门店：幂等返回当前绑定，不消耗次数', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(activeCurrent);
    ctx.store.findUnique.mockResolvedValue({
      id: 's1',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });

    await ctx.service.rebind('u1', 's1');

    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
  });

  it('当前门店已停用：旧行 ENDED（非 REPLACED），不占换绑次数', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce({
        ...activeCurrent,
        store: { id: 's1', status: 'INACTIVE', deletedAt: null },
      })
      .mockResolvedValueOnce(bindingView({ id: 'b-new', storeId: 's2' }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });
    ctx.channelBinding.count.mockResolvedValue(2); // 已用满也不拦截（停用不是顾客主动换绑）

    await ctx.service.rebind('u1', 's2');

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    expect(ctx.channelBinding.create).toHaveBeenCalled();
    expect(ctx.channelBinding.update).not.toHaveBeenCalled(); // 无 replacedById
  });

  it('目标门店不存在/停用：拒绝', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(activeCurrent);
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'INACTIVE',
      deletedAt: null,
      dealer: null,
    });

    await expect(ctx.service.rebind('u1', 's2')).rejects.toMatchObject({
      errorCode: CHANNEL_ERRORS.STORE_UNAVAILABLE,
    });
  });

  it('无 ACTIVE 绑定：拒绝换绑（首次选店走领券）', async () => {
    await expect(ctx.service.rebind('u1', 's2')).rejects.toMatchObject({
      errorCode: CHANNEL_ERRORS.BINDING_NOT_FOUND,
    });
  });

  it('admin 代客换绑：来源记 ADMIN（审计可区分）', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(activeCurrent)
      .mockResolvedValueOnce(bindingView({ id: 'b-new', storeId: 's2' }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });

    await ctx.service.rebind('u1', 's2', 'ADMIN');

    expect(ctx.channelBinding.create.mock.calls[0][0].data).toMatchObject({
      source: 'ADMIN',
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ source: 'ADMIN' }),
      }),
    );
  });
});

describe('ChannelBindingService.listForAdmin / historyForAdmin', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('默认只查 ACTIVE；搜索顾客命中 username/nickname/phone', async () => {
    ctx.channelBinding.findMany.mockResolvedValue([
      { id: 'b1', status: 'ACTIVE', user: { id: 'u1' } },
    ]);
    ctx.channelBinding.count.mockResolvedValue(1);

    const result = await ctx.service.listForAdmin({ search: '138', page: 2, pageSize: 20 });

    const findArgs = ctx.channelBinding.findMany.mock.calls[0][0];
    expect(findArgs.where.status).toBe('ACTIVE');
    expect(findArgs.where.user.OR).toHaveLength(3);
    expect(findArgs.skip).toBe(20);
    expect(findArgs.take).toBe(20);
    expect(result).toMatchObject({ total: 1, page: 2, pageSize: 20, totalPages: 1 });
  });

  it('历史链：replacedById 批量补查下一条', async () => {
    ctx.channelBinding.findMany
      .mockResolvedValueOnce([
        { id: 'b2', status: 'ACTIVE', replacedById: null },
        { id: 'b1', status: 'REPLACED', replacedById: 'b2' },
      ])
      .mockResolvedValueOnce([
        {
          id: 'b2',
          status: 'ACTIVE',
          storeId: 's2',
          createdAt: new Date(),
          store: { name: '二店' },
        },
      ]);

    const items = await ctx.service.historyForAdmin('u1');

    expect(ctx.channelBinding.findMany.mock.calls[1][0].where).toEqual({ id: { in: ['b2'] } });
    expect(items[0].replacedBy).toBeNull();
    expect(items[1].replacedBy).toMatchObject({ id: 'b2', status: 'ACTIVE' });
  });
});

describe('ChannelBindingService.applyWecomAdd（活码加好友）', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  function mockPairedStaff() {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      name: '美容师甲',
      storeId: 's1',
      store: { id: 's1', status: 'ACTIVE', deletedAt: null, dealer: { externalId: 7 } },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
  }

  it('无 ACTIVE：新建绑定（门店=美容师所属门店 + 经销商快照）并发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue(null);
    ctx.channelBinding.create.mockResolvedValue({ id: 'b1', storeId: 's1' });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'u1',
        storeId: 's1',
        storeStaffId: 'st1',
        dealerExternalId: 7,
        source: 'WECOM_ADD',
        status: 'ACTIVE',
      }),
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_bound',
        userId: 'u1',
        payload: expect.objectContaining({
          bindingId: 'b1',
          storeStaffId: 'st1',
          employeeId: 'e1',
          storeId: 's1',
          source: 'WECOM_ADD',
        }),
      }),
    );
  });

  it('有 ACTIVE：只覆盖美容师槽位，门店不动，旧值进事件审计', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's-original',
      storeStaffId: 'st-old',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'b1',
        status: 'ACTIVE',
        OR: [{ storeStaffId: null }, { storeStaffId: { not: 'st1' } }],
      },
      data: { storeStaffId: 'st1' },
    });
    // 没有门店槽位写入
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ storeId: expect.anything() }) }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_bound',
        payload: expect.objectContaining({
          storeId: 's-original',
          storeStaffId: 'st1',
          previousStoreStaffId: 'st-old',
        }),
      }),
    );
  });

  it('幂等：同一好友事件重复（同一美容师）不重复写、不发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('并发建 ACTIVE 冲突（P2002）：重查后补美容师槽位，不重复建行', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(null) // 首次查：无 ACTIVE
      .mockResolvedValueOnce({ id: 'b1', storeId: 's1', storeStaffId: null }); // P2002 后重查
    ctx.channelBinding.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2002',
        clientVersion: '7.2.0',
      }),
    );

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { storeStaffId: 'st1' } }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
  });

  it('顾客尚未 OneID 归并到 User：跳过（不写错人）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      storeId: 's1',
      store: { id: 's1', status: 'ACTIVE', deletedAt: null, dealer: null },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: null });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
  });

  it('员工未配对美容师：跳过', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue(null);

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
  });

  it('员工未建档/停用：跳过', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: false });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.storeStaff.findFirst).not.toHaveBeenCalled();
  });

  it('美容师门店已停用：只绑人，不落门店', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      storeId: 's1',
      store: { id: 's1', status: 'INACTIVE', deletedAt: null, dealer: { externalId: 7 } },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
    ctx.channelBinding.findFirst.mockResolvedValue(null);

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.create.mock.calls[0][0].data).toMatchObject({
      storeId: null,
      storeStaffId: 'st1',
      dealerExternalId: null,
    });
  });
});

describe('ChannelBindingService.endActiveForStore', () => {
  it('门店停用：批量置 ENDED 并返回条数', async () => {
    const ctx = createCtx();
    ctx.channelBinding.updateMany.mockResolvedValue({ count: 3 });

    const count = await ctx.service.endActiveForStore('s1');

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { storeId: 's1', status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    expect(count).toBe(3);
  });
});
