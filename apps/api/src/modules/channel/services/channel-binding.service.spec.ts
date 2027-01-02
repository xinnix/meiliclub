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
      storeId: 's1',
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
  const contact = {
    findFirst: vi.fn(async () => null as any),
    findMany: vi.fn(async () => [] as any[]),
  };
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
  storeStaff: { storeId: 's1' },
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
              employee: expect.objectContaining({
                select: expect.objectContaining({ avatar: true, title: true }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('美容师未配对 Employee：avatar/title 为 null', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(
      bindingView({
        storeStaff: {
          id: 'st1',
          name: '美容师甲',
          phone: '13800000001',
          storeId: 's1',
          employee: null,
        },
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

  it('门店停用：惰性置 ENDED 并返回无绑定', async () => {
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

  it('跨店切换成功后有待提示：返回 switchNotice（新店名/美容师名/消耗 1 次/剩余次数/切换时刻）', async () => {
    const switchedAt = new Date('2027-01-15T08:00:00Z');
    ctx.channelBinding.findFirst.mockResolvedValue(
      bindingView({ switchNoticePendingAt: switchedAt }),
    );
    ctx.channelBinding.count.mockResolvedValue(1);

    const result = await ctx.service.getMine('u1');

    expect(result.remainingRebinds).toBe(1);
    expect(result.switchNotice).toEqual({
      bindingId: 'b1',
      storeId: 's1',
      storeName: '门店一',
      storeStaffId: 'st1',
      staffName: '美容师甲',
      consumedRebinds: 1,
      remainingRebinds: 1,
      switchedAt,
    });
  });

  it('无待提示（或未 ack 以外的普通绑定）：switchNotice 为 null', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(bindingView());
    ctx.channelBinding.count.mockResolvedValue(0);

    const result = await ctx.service.getMine('u1');

    expect(result.switchNotice).toBeNull();
  });

  it('ackSwitchNotice：清空当前用户 ACTIVE 行的待提示时刻', async () => {
    ctx.channelBinding.updateMany.mockResolvedValue({ count: 1 });

    const result = await ctx.service.ackSwitchNotice('u1');

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', status: 'ACTIVE', switchNoticePendingAt: { not: null } },
      data: { switchNoticePendingAt: null },
    });
    expect(result).toEqual({ acknowledged: true });
  });

  it('ackSwitchNotice：无待提示时 acknowledged=false', async () => {
    ctx.channelBinding.updateMany.mockResolvedValue({ count: 0 });

    const result = await ctx.service.ackSwitchNotice('u1');

    expect(result).toEqual({ acknowledged: false });
  });

  it('跨店错配：binding.storeId 非空且 storeStaff.storeId 不同 → 美容师按 null 返回（不展示错配美容师）', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(
      bindingView({
        storeId: 's1',
        storeStaff: {
          id: 'st1',
          name: '美容师甲',
          phone: '13800000001',
          storeId: 's-other',
          employee: { avatar: 'images/employee/e1.jpg', title: '资深美容师' },
        },
      }),
    );
    ctx.channelBinding.count.mockResolvedValue(2);

    const result = await ctx.service.getMine('u1');

    expect(result.binding?.storeStaff).toBeNull();
    expect(result.binding?.storeStaffId).toBeNull();
    expect((result.binding as any)?.staffWecomAdded).toBe(false);
    // 查询必须带出 storeStaff.storeId 用于同店比较
    expect(ctx.channelBinding.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          storeStaff: expect.objectContaining({
            select: expect.objectContaining({ storeId: true }),
          }),
        }),
      }),
    );
  });
});

describe('ChannelBindingService.rebind', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('换绑成功（跨店）：旧行 REPLACED + replacedById 审计链，不属于目标门店的美容师清空', async () => {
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
      storeStaffId: null, // 美容师属门店 s1，不属于目标门店 s2 → 清空
      staffWecomAddedAt: null,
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
          storeStaffId: undefined,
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

  it('换绑（美容师属于目标门店）：保留美容师槽位与企微加好友确认时刻', async () => {
    const addedAt = new Date('2026-12-05T10:00:00Z');
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce({
        ...activeCurrent,
        staffWecomAddedAt: addedAt,
        storeStaff: { storeId: 's2' },
      })
      .mockResolvedValueOnce(bindingView({ id: 'b-new', storeId: 's2' }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });

    await ctx.service.rebind('u1', 's2');

    expect(ctx.channelBinding.create.mock.calls[0][0].data).toMatchObject({
      storeId: 's2',
      storeStaffId: 'st1',
      staffWecomAddedAt: addedAt,
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.store_bound',
        payload: expect.objectContaining({ storeId: 's2', storeStaffId: 'st1' }),
      }),
    );
  });

  it('换绑（美容师 storeId 为空）：视为不属于目标门店，清空美容师槽位', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce({
        ...activeCurrent,
        storeStaff: { storeId: null },
      })
      .mockResolvedValueOnce(bindingView({ id: 'b-new', storeId: 's2' }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 7 },
    });

    await ctx.service.rebind('u1', 's2');

    expect(ctx.channelBinding.create.mock.calls[0][0].data).toMatchObject({
      storeId: 's2',
      storeStaffId: null,
      staffWecomAddedAt: null,
    });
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
    expect(result.items[0]).toMatchObject({ contactNickname: null, contactPhone: null });
  });

  it('跨店防御：binding.storeId 与 storeStaff.storeId 不同时列表置空 storeStaff/storeStaffId', async () => {
    ctx.channelBinding.findMany.mockResolvedValue([
      {
        id: 'b1',
        status: 'ACTIVE',
        userId: 'u1',
        storeId: 's1',
        storeStaffId: 'st1',
        staffWecomAddedAt: new Date(),
        storeStaff: { id: 'st1', name: '美容师甲', storeId: 's-other' },
        user: { id: 'u1' },
      },
      {
        id: 'b2',
        status: 'ACTIVE',
        userId: 'u2',
        storeId: 's1',
        storeStaffId: 'st2',
        staffWecomAddedAt: new Date(),
        storeStaff: { id: 'st2', name: '美容师乙', storeId: 's1' },
        user: { id: 'u2' },
      },
    ]);
    ctx.channelBinding.count.mockResolvedValue(2);

    const result = await ctx.service.listForAdmin({ page: 1, pageSize: 10 });

    const cross = result.items.find((i: any) => i.id === 'b1');
    expect(cross.storeStaff).toBeNull();
    expect(cross.storeStaffId).toBeNull();
    expect(cross.staffWecomAdded).toBe(false);
    const same = result.items.find((i: any) => i.id === 'b2');
    expect(same.storeStaff).toMatchObject({ id: 'st2', storeId: 's1' });
    expect(same.storeStaffId).toBe('st2');
    expect(same.staffWecomAdded).toBe(true);
  });

  it('列表行附带 Contact 企微资料回退（contactNickname/contactPhone，同用户多条取最近非空）', async () => {
    ctx.channelBinding.findMany.mockResolvedValue([
      {
        id: 'b1',
        status: 'ACTIVE',
        userId: 'u1',
        user: { id: 'u1', username: 'wx_oIyFf7abcdef', nickname: null, phone: null },
      },
      {
        id: 'b2',
        status: 'ACTIVE',
        userId: 'u2',
        user: { id: 'u2', username: 'alice', nickname: '小爱', phone: '13811111111' },
      },
    ]);
    ctx.channelBinding.count.mockResolvedValue(2);
    ctx.contact.findMany.mockResolvedValue([
      {
        userId: 'u1',
        nickname: null,
        phone: null,
        lastActiveAt: new Date('2026-12-19T10:00:00Z'),
      },
      {
        userId: 'u1',
        nickname: '企微小美',
        phone: '13912345678',
        lastActiveAt: new Date('2026-12-18T10:00:00Z'),
      },
      {
        userId: 'u2',
        nickname: '企微昵称',
        phone: '13999999999',
        lastActiveAt: new Date('2026-12-17T10:00:00Z'),
      },
    ]);

    const result = await ctx.service.listForAdmin({ page: 1, pageSize: 10 });

    expect(ctx.contact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['u1', 'u2'] } },
        orderBy: { lastActiveAt: 'desc' },
      }),
    );
    expect(result.items.find((i: any) => i.id === 'b1')).toMatchObject({
      contactNickname: '企微小美',
      contactPhone: '13912345678',
    });
    expect(result.items.find((i: any) => i.id === 'b2')).toMatchObject({
      contactNickname: '企微昵称',
      contactPhone: '13999999999',
    });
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

  it('同店（有 ACTIVE）：只覆盖美容师槽位，门店不动，旧值进事件审计', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1', // 与美容师所属门店相同 → 非跨店
      storeStaffId: 'st-old',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'b1',
        status: 'ACTIVE',
        OR: [{ storeStaffId: null }, { storeStaffId: { not: 'st1' } }, { staffWecomAddedAt: null }],
      },
      data: { storeStaffId: 'st1', staffWecomAddedAt: expect.any(Date) },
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
          storeId: 's1',
          storeStaffId: 'st1',
          previousStoreStaffId: 'st-old',
        }),
      }),
    );
  });

  it('幂等：同一好友事件重复（同一美容师且已确认加企微）不重复写、不发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2026-12-01T00:00:00Z'),
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('分享继承同美容师（staffWecomAddedAt 为空）后真正加企微：回填 staffWecomAddedAt 并发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: null,
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { storeStaffId: 'st1', staffWecomAddedAt: expect.any(Date) },
      }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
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
      expect.objectContaining({
        data: { storeStaffId: 'st1', staffWecomAddedAt: expect.any(Date) },
      }),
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

  it('G1 门店槽位回填：ACTIVE 无门店 + 美容师有所属门店 → guard 回填，事件带 backfilledStore + 回填后 storeId', async () => {
    mockPairedStaff(); // 美容师 st1 属门店 s1（usable，dealer externalId 7）
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: null, // 美容师-only 行
      storeStaffId: 'st-old',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    // 回填：guard id+ACTIVE+storeId:null，写门店 + 经销商快照
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE', storeId: null },
      data: { storeId: 's1', dealerExternalId: 7 },
    });
    // 事件 storeId 用回填后的最终值（不是旧 active.storeId null）
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_bound',
        payload: expect.objectContaining({
          bindingId: 'b1',
          storeStaffId: 'st1',
          storeId: 's1',
          previousStoreStaffId: 'st-old',
          backfilledStore: true,
        }),
      }),
    );
  });

  it('G1 同美容师幂等早退不挡门店回填：只回填门店、不发事件', async () => {
    mockPairedStaff(); // st1
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: null,
      storeStaffId: 'st1', // 与本次加好友同一美容师且已确认加企微 → overwriteBeautician 早退
      staffWecomAddedAt: new Date('2026-12-01T00:00:00Z'),
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    // 回填独立于美容师槽位变化：早退分支照样补门店
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE', storeId: null },
      data: { storeId: 's1', dealerExternalId: 7 },
    });
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('G1 美容师无所属可用门店：不回填，事件不带 backfilledStore', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      storeId: 's1',
      store: { id: 's1', status: 'INACTIVE', deletedAt: null, dealer: { externalId: 7 } },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: null,
      storeStaffId: 'st-old',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    // 无门店可回填（staffRef.storeId=null），只覆盖美容师
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ storeId: expect.anything() }) }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_bound',
        payload: expect.objectContaining({ storeStaffId: 'st1', backfilledStore: undefined }),
      }),
    );
  });

  it('G1 已有门店（含并发 guard 落空）：不覆盖', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1', // 同店，走非跨店的普通覆盖路径
      storeStaffId: 'st-old',
    });
    // 并发场景：guard（storeId:null 条件）落空 → count 0
    ctx.channelBinding.updateMany.mockResolvedValue({ count: 0 });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    // 门店槽位零写入（只有美容师覆盖的 updateMany）
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ storeId: expect.anything() }) }),
    );
  });

  it('跨店且换绑次数已用完：跳过覆盖、不改门店，只发 switch_skipped 审计（不发 beautician_bound）', async () => {
    mockPairedStaff(); // 美容师 st1 属门店 s1
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's-other',
      storeStaffId: 'st-old',
    });
    ctx.channelBinding.count.mockResolvedValue(2); // 12 个月内已用满

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
  });

  it('跨店：美容师 storeId 为空且 binding 已有门店 → 视为不同店跳过', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      name: '美容师甲',
      storeId: null,
      store: null,
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's-other',
      storeStaffId: 'st-old',
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });
});

describe('ChannelBindingService.applyWecomAdd 跨店随美容师切换（方案 C）', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  function mockPairedStaff() {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      name: '美容师乙',
      storeId: 's1',
      store: { id: 's1', status: 'ACTIVE', deletedAt: null, dealer: { externalId: 7 } },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
  }

  const crossStoreActive = {
    id: 'b1',
    storeId: 's-old',
    storeStaffId: 'st-old',
    staffWecomAddedAt: new Date('2026-12-01T00:00:00Z'),
  };

  it('跨店且有剩余次数：单事务旧行 REPLACED + 新行 ACTIVE（新店/新美容师/待提示），计 1 次换绑并发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue(crossStoreActive);
    ctx.channelBinding.count.mockResolvedValue(0); // 已用 0 次 → 剩余 2

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    // 配额统计按 REPLACED 行（只统计 12 个月窗口内）
    expect(ctx.channelBinding.count).toHaveBeenCalledWith({
      where: { userId: 'u1', status: 'REPLACED', updatedAt: { gte: expect.any(Date) } },
    });
    // 旧行 REPLACED，一个新行；replacedById 指向新行
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE' },
      data: { status: 'REPLACED' },
    });
    const createData = ctx.channelBinding.create.mock.calls[0][0].data;
    expect(createData).toMatchObject({
      userId: 'u1',
      storeId: 's1',
      storeStaffId: 'st1',
      dealerExternalId: 7,
      source: 'WECOM_ADD',
      status: 'ACTIVE',
      switchNoticePendingAt: expect.any(Date),
    });
    expect(createData.staffWecomAddedAt).toBeInstanceOf(Date);
    expect(ctx.channelBinding.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { replacedById: 'b-new' },
    });
    // 仍发 channel.beautician_bound，带跨店审计字段且 storeId 为新店
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_bound',
        userId: 'u1',
        contactId: 'c1',
        externalUserId: 'woExt1',
        payload: expect.objectContaining({
          bindingId: 'b-new',
          storeId: 's1',
          storeStaffId: 'st1',
          employeeId: 'e1',
          source: 'WECOM_ADD',
          storeSwitched: true,
          previousStoreId: 's-old',
          previousStoreStaffId: 'st-old',
        }),
      }),
    );
  });

  it('换绑次数已用完：整条绑定保持不动 + warn + 审计事件 beautician_switch_skipped，不发 beautician_bound', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue(crossStoreActive);
    ctx.channelBinding.count.mockResolvedValue(2); // 12 个月内已用满

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.update).not.toHaveBeenCalled();
    expect(ctx.events.emit).toHaveBeenCalledTimes(1);
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.beautician_switch_skipped',
        userId: 'u1',
        contactId: 'c1',
        externalUserId: 'woExt1',
        payload: {
          reason: 'REBIND_LIMIT_EXCEEDED',
          contactId: 'c1',
          externalUserId: 'woExt1',
          previousStoreId: 's-old',
          previousStoreStaffId: 'st-old',
          attemptedStoreId: 's1',
          attemptedStoreStaffId: 'st1',
        },
      }),
    );
    expect(ctx.events.emit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
  });

  it('重复回调幂等：已切到目标门店+美容师后再次回调不重复切、不重复计次、不发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b-new',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2027-01-15T08:00:00Z'),
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.count).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('同店（含次数已用完）：仍只覆盖美容师，不切换门店不计次', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      storeStaffId: 'st-old',
      staffWecomAddedAt: null,
    });
    ctx.channelBinding.count.mockResolvedValue(2);

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.count).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'b1',
        status: 'ACTIVE',
        OR: [{ storeStaffId: null }, { storeStaffId: { not: 'st1' } }, { staffWecomAddedAt: null }],
      },
      data: { storeStaffId: 'st1', staffWecomAddedAt: expect.any(Date) },
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
  });

  it('新美容师门店不可用且跨店（staffRef.storeId=null，美容师属 s1，原门店 s-old）：不跨店切换也不写入（同店不变量）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });
    ctx.storeStaff.findFirst.mockResolvedValue({
      id: 'st1',
      name: '美容师乙',
      storeId: 's1',
      store: { id: 's1', status: 'INACTIVE', deletedAt: null, dealer: { externalId: 7 } },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', userId: 'u1' });
    ctx.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's-old',
      storeStaffId: 'st-old',
      staffWecomAddedAt: null,
    });

    await ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' });

    expect(ctx.channelBinding.count).not.toHaveBeenCalled();
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('并发 P2002：另一条回调已切到同一目标门店+美容师 → 重查后幂等收敛，不抛错不重复发事件', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValueOnce(crossStoreActive).mockResolvedValueOnce({
      id: 'b-new',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2027-01-15T08:00:00Z'),
    });
    ctx.channelBinding.count.mockResolvedValue(0);
    ctx.channelBinding.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2002',
        clientVersion: '7.2.0',
      }),
    );

    await expect(
      ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' }),
    ).resolves.toBeUndefined();

    expect(ctx.channelBinding.create).toHaveBeenCalledTimes(1);
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('并发 P2002 且重查状态不匹配：与 rebind 一致抛 BINDING_CONFLICT', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValueOnce(crossStoreActive).mockResolvedValueOnce({
      id: 'b-other',
      storeId: 's-other',
      storeStaffId: 'st-other',
      staffWecomAddedAt: new Date('2027-01-15T08:00:00Z'),
    });
    ctx.channelBinding.count.mockResolvedValue(0);
    ctx.channelBinding.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2002',
        clientVersion: '7.2.0',
      }),
    );

    await expect(
      ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' }),
    ).rejects.toMatchObject({ errorCode: CHANNEL_ERRORS.BINDING_CONFLICT });
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('并发旧行已非 ACTIVE（retired.count=0）且重查已切到目标：幂等收敛不抛错', async () => {
    mockPairedStaff();
    ctx.channelBinding.findFirst.mockResolvedValueOnce(crossStoreActive).mockResolvedValueOnce({
      id: 'b-new',
      storeId: 's1',
      storeStaffId: 'st1',
      staffWecomAddedAt: new Date('2027-01-15T08:00:00Z'),
    });
    ctx.channelBinding.count.mockResolvedValue(0);
    ctx.channelBinding.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      ctx.service.applyWecomAdd({ externalUserId: 'woExt1', ownerWecomUserid: 'empWecom1' }),
    ).resolves.toBeUndefined();

    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });
});

describe('ChannelBindingService.ensureStoreSlot（门店槽位 + G5 store_bound 事件）', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('无 ACTIVE：建行（source 透传）+ 发 store_bound（dedupeKey=bindingId）', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue(null);

    const result = await ctx.service.ensureStoreSlot(ctx.prisma, {
      userId: 'u1',
      storeId: 's9',
      dealerExternalId: 88,
      source: 'ITEMCODE_SCAN',
    });

    expect(ctx.channelBinding.create.mock.calls[0][0].data).toMatchObject({
      userId: 'u1',
      storeId: 's9',
      dealerExternalId: 88,
      source: 'ITEMCODE_SCAN',
      status: 'ACTIVE',
    });
    expect(result).toEqual({ bindingId: 'b-new', storeId: 's9', created: true, filled: true });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.store_bound',
        userId: 'u1',
        dedupeKey: 'store-bound:b-new',
        payload: { bindingId: 'b-new', storeId: 's9', source: 'ITEMCODE_SCAN' },
      }),
    );
  });

  it('已有 ACTIVE 门店：不覆盖、不发事件', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue({ id: 'b1', storeId: 's1' });

    const result = await ctx.service.ensureStoreSlot(ctx.prisma, {
      userId: 'u1',
      storeId: 's9',
    });

    expect(result).toEqual({ bindingId: 'b1', storeId: 's1', created: false, filled: false });
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('有 ACTIVE 无门店：补槽 + 发事件（source 默认 STORE_CLAIM，存量调用方不动）', async () => {
    ctx.channelBinding.findFirst.mockResolvedValue({ id: 'b1', storeId: null });

    const result = await ctx.service.ensureStoreSlot(ctx.prisma, {
      userId: 'u1',
      storeId: 's2',
    });

    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'ACTIVE', storeId: null },
      data: { storeId: 's2', dealerExternalId: null },
    });
    expect(result).toEqual({ bindingId: 'b1', storeId: 's2', created: false, filled: true });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.store_bound',
        dedupeKey: 'store-bound:b1',
        payload: { bindingId: 'b1', storeId: 's2', source: 'STORE_CLAIM' },
      }),
    );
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

describe('ChannelBindingService.inheritFromReferrer（商品分享归属继承）', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  const referrerActive = (overrides: Record<string, any> = {}) => ({
    id: 'b-ref',
    storeId: 's1',
    storeStaffId: 'st1',
    dealerExternalId: 100,
    store: {
      id: 's1',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 100 },
    },
    storeStaff: {
      id: 'st1',
      isActive: true,
      storeId: 's1',
    },
    ...overrides,
  });

  it('自推或空推荐人：直接跳过不查库', async () => {
    expect(
      await ctx.service.inheritFromReferrer(ctx.prisma, { userId: 'u1', referrerId: 'u1' }),
    ).toEqual({ inherited: false, reason: 'SELF_OR_EMPTY' });
    expect(
      await ctx.service.inheritFromReferrer(ctx.prisma, { userId: 'u1', referrerId: '' }),
    ).toEqual({ inherited: false, reason: 'SELF_OR_EMPTY' });
    expect(ctx.channelBinding.findFirst).not.toHaveBeenCalled();
  });

  it('B 无绑定：新建 REFERRAL_SHARE 绑定（staffWecomAddedAt=null），只发 store_bound 不发 beautician_bound', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(referrerActive())
      .mockResolvedValueOnce(null);

    const res = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });

    expect(res).toEqual({
      inherited: true,
      bindingId: 'b-new',
      storeId: 's1',
      storeStaffId: 'st1',
    });
    expect(ctx.channelBinding.create).toHaveBeenCalledWith({
      data: {
        userId: 'u-b',
        storeId: 's1',
        storeStaffId: 'st1',
        staffWecomAddedAt: null,
        dealerExternalId: 100,
        source: 'REFERRAL_SHARE',
        status: 'ACTIVE',
      },
      select: { id: true, storeId: true, storeStaffId: true },
    });
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'channel.store_bound',
        userId: 'u-b',
        payload: expect.objectContaining({ source: 'REFERRAL_SHARE', storeId: 's1' }),
      }),
    );
    expect(ctx.events.emit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'channel.beautician_bound' }),
    );
  });

  it('B 已有同店且无美容师：仅补填 storeStaffId，保留原 source 与 storeId', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(referrerActive())
      .mockResolvedValueOnce({ id: 'b-b', storeId: 's1', storeStaffId: null });

    const res = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });

    expect(res).toEqual({
      inherited: true,
      bindingId: 'b-b',
      storeId: 's1',
      storeStaffId: 'st1',
    });
    expect(ctx.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'b-b', status: 'ACTIVE', storeId: 's1', storeStaffId: null },
      data: { storeStaffId: 'st1' },
    });
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
  });

  it('B 已有不同门店：严禁覆盖门店、严禁跨店继承美容师', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(referrerActive())
      .mockResolvedValueOnce({ id: 'b-b', storeId: 's-other', storeStaffId: null });

    const res = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });

    expect(res).toEqual({ inherited: false, reason: 'ALREADY_BOUND' });
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
  });

  it('B 已有美容师：严禁覆盖', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(referrerActive())
      .mockResolvedValueOnce({ id: 'b-b', storeId: 's1', storeStaffId: 'st-existing' });

    const res = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });

    expect(res).toEqual({ inherited: false, reason: 'ALREADY_BOUND' });
    expect(ctx.channelBinding.create).not.toHaveBeenCalled();
    expect(ctx.channelBinding.updateMany).not.toHaveBeenCalled();
  });

  it('A 门店已停用或美容师跨店/停用：停用门店不继承，跨店美容师被过滤', async () => {
    ctx.channelBinding.findFirst.mockResolvedValueOnce(
      referrerActive({
        store: { id: 's1', status: 'INACTIVE', deletedAt: null, dealer: { externalId: 100 } },
      }),
    );
    expect(
      await ctx.service.inheritFromReferrer(ctx.prisma, { userId: 'u-b', referrerId: 'u-a' }),
    ).toEqual({ inherited: false, reason: 'REFERRER_UNUSABLE' });

    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(
        referrerActive({ storeStaff: { id: 'st1', isActive: false, storeId: 's1' } }),
      )
      .mockResolvedValueOnce(null);
    const resOnlyStore = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });
    expect(resOnlyStore).toMatchObject({ inherited: true, storeId: 's1', storeStaffId: null });

    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(
        referrerActive({ storeStaff: { id: 'st1', isActive: true, storeId: 's-other' } }),
      )
      .mockResolvedValueOnce(null);
    const resNoCross = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });
    expect(resNoCross).toMatchObject({ inherited: true, storeId: 's1', storeStaffId: null });
  });

  it('并发撞 partial unique 约束（P2002）：安全返回 CONFLICT 不抛错阻断建单', async () => {
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce(referrerActive())
      .mockResolvedValueOnce(null);
    ctx.channelBinding.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2002',
        clientVersion: '7.2.0',
      }),
    );

    const res = await ctx.service.inheritFromReferrer(ctx.prisma, {
      userId: 'u-b',
      referrerId: 'u-a',
    });
    expect(res).toEqual({ inherited: false, reason: 'CONFLICT' });
  });

  it('rebind 保留原 staffWecomAddedAt（同店美容师：企微加好友确认时刻不因换店丢失）', async () => {
    const addedAt = new Date('2026-12-05T10:00:00Z');
    ctx.channelBinding.findFirst
      .mockResolvedValueOnce({
        id: 'b1',
        storeId: 's1',
        storeStaffId: 'st1',
        staffWecomAddedAt: addedAt,
        store: { id: 's1', status: 'ACTIVE', deletedAt: null },
        storeStaff: { storeId: 's2' },
      })
      .mockResolvedValueOnce(bindingView({ storeId: 's2', staffWecomAddedAt: addedAt }));
    ctx.store.findUnique.mockResolvedValue({
      id: 's2',
      status: 'ACTIVE',
      deletedAt: null,
      dealer: { externalId: 22 },
    });

    await ctx.service.rebind('u1', 's2');

    expect(ctx.channelBinding.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          storeId: 's2',
          storeStaffId: 'st1',
          staffWecomAddedAt: addedAt,
        }),
      }),
    );
  });
});
