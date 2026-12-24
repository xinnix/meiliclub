import { describe, expect, it, vi } from 'vitest';
import { customerRouter } from './customer.router';

/**
 * 客户列表专属美容师补查（item 123）：
 * - 由该用户 ACTIVE ChannelBinding.storeStaffId → StoreStaff.name / 门店名
 * - 批量 in 查询（一次 findMany，不按行 N+1）
 * - 未配对企微成员（employeeId 为空）标注 advisorWecomPaired=false
 */

const row = (over: Record<string, any> = {}) => ({
  id: 'c1',
  contactId: 'c1',
  userId: 'u1',
  mergeStatus: 'MERGED',
  nickname: '小明',
  avatarUrl: null,
  phone: '13800000000',
  paidAmountFen: null,
  pointsBalance: null,
  totalPaidFen: null,
  ownerName: null,
  ownerEmployeeId: null,
  lastActiveAt: new Date('2026-12-01T00:00:00Z'),
  createdAt: new Date('2026-11-01T00:00:00Z'),
  profileSummary: null,
  profileUpdatedAt: null,
  tags: [],
  metadata: null,
  ...over,
});

function createCaller(
  rows: any[],
  bindings: Array<{
    userId: string;
    storeId: string | null;
    storeStaffId: string | null;
    storeStaff: { id: string; name: string; employeeId: string | null } | null;
    store: { id: string; name: string } | null;
  }>,
) {
  const findMany = vi.fn(async (_args: any) => bindings);
  const $queryRaw = vi
    .fn()
    .mockResolvedValueOnce(rows)
    .mockResolvedValueOnce([{ count: rows.length }]);
  const prisma: any = { $queryRaw, channelBinding: { findMany } };
  const caller = customerRouter.createCaller({
    prisma,
    user: { id: 'admin1', permissions: ['contact:read'], roles: [] },
  } as any);
  return { caller, findMany, $queryRaw };
}

describe('customer.list 专属美容师补查', () => {
  it('批量补查 ACTIVE 绑定（一次 in 查询），返回美容师 / 门店 / 是否配对企微成员', async () => {
    const rows = [
      row({ id: 'c1', contactId: 'c1', userId: 'u1' }),
      row({ id: 'c2', contactId: 'c2', userId: 'u2' }),
      row({ id: 'c3', contactId: 'c3', userId: 'u3' }),
      row({ id: 'c4', contactId: 'c4', userId: null, mergeStatus: 'CONTACT_ONLY' }),
    ];
    const bindings = [
      {
        userId: 'u1',
        storeId: 's1',
        storeStaffId: 'st1',
        storeStaff: { id: 'st1', name: '美容师甲', employeeId: 'e1' },
        store: { id: 's1', name: '门店一' },
      },
      {
        userId: 'u2',
        storeId: 's2',
        storeStaffId: 'st2',
        storeStaff: { id: 'st2', name: '美容师乙', employeeId: null },
        store: { id: 's2', name: '门店二' },
      },
    ];

    const { caller, findMany } = createCaller(rows, bindings);

    const res = await caller.list({ page: 1, limit: 20 });

    // 一次批量查询（排除 null userId，只查 ACTIVE）
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['u1', 'u2', 'u3'] }, status: 'ACTIVE' },
      }),
    );

    const byContact = Object.fromEntries(res.items.map((i: any) => [i.contactId, i]));
    expect(byContact.c1).toMatchObject({
      hasAdvisor: true,
      advisorStaffId: 'st1',
      advisorStaffName: '美容师甲',
      advisorStoreId: 's1',
      advisorStoreName: '门店一',
      advisorWecomPaired: true,
    });
    expect(byContact.c2).toMatchObject({
      hasAdvisor: true,
      advisorStaffName: '美容师乙',
      advisorStoreName: '门店二',
      advisorWecomPaired: false,
    });
    expect(byContact.c3).toMatchObject({
      hasAdvisor: false,
      advisorStaffId: null,
      advisorStaffName: null,
      advisorStoreName: null,
      advisorWecomPaired: null,
    });
    expect(byContact.c4).toMatchObject({ hasAdvisor: false, advisorStaffName: null });
    expect(res.total).toBe(4);
  });

  it('绑定无 storeStaffId（仅选店）不算专属顾问', async () => {
    const rows = [row({ id: 'c1', contactId: 'c1', userId: 'u1' })];
    const bindings = [
      {
        userId: 'u1',
        storeId: 's1',
        storeStaffId: null,
        storeStaff: null,
        store: { id: 's1', name: '门店一' },
      },
    ];
    const { caller } = createCaller(rows, bindings);

    const res = await caller.list({ page: 1, limit: 20 });

    expect(res.items[0]).toMatchObject({
      hasAdvisor: false,
      advisorStaffName: null,
      advisorStoreName: null,
      advisorWecomPaired: null,
    });
  });
});

describe('customer.getOne 客户 360 详情查询', () => {
  function createDetailCaller(overrides: Record<string, any> = {}) {
    const prisma: any = {
      contact: {
        findUnique: vi.fn(async () => null),
        findFirst: vi.fn(async () => null),
        ...overrides.contact,
      },
      user: {
        findUnique: vi.fn(async () => null),
        ...overrides.user,
      },
      channelBinding: {
        findFirst: vi.fn(async () => null),
        ...overrides.channelBinding,
      },
      order: { count: vi.fn(async () => 2), ...overrides.order },
      coupon: { count: vi.fn(async () => 1), ...overrides.coupon },
      contactMemory: { count: vi.fn(async () => 3), ...overrides.contactMemory },
      conversationSession: { count: vi.fn(async () => 4), ...overrides.conversationSession },
      skinReport: { findMany: vi.fn(async () => []), ...overrides.skinReport },
    };
    return customerRouter.createCaller({
      prisma,
      user: { id: 'admin1', permissions: ['contact:read'], roles: [] },
    } as any);
  }

  it('MERGED 客户返回完整双口径归属、会员等级与计数', async () => {
    const caller = createDetailCaller({
      contact: {
        findUnique: vi.fn(async () => ({
          id: 'c1',
          openId: 'kf_1',
          unionId: 'u_union',
          userId: 'u1',
          externalUserId: 'ext_1',
          nickname: '林小美',
          avatarUrl: null,
          phone: '13800138000',
          gender: 2,
          status: 'ACTIVE',
          intentLevel: 'HIGH',
          utmSource: 'douyin',
          utmMedium: null,
          utmCampaign: null,
          utmContent: null,
          firstActiveAt: new Date('2026-10-01T00:00:00Z'),
          lastActiveAt: new Date('2026-12-20T00:00:00Z'),
          convertedAt: null,
          paidAmountFen: 50000,
          ownerEmployeeId: 'e1',
          tags: [],
          profileSummary: '混合肌',
          profilePoints: null,
          profileUpdatedAt: null,
          metadata: null,
          createdAt: new Date('2026-10-01T00:00:00Z'),
          owner: { id: 'e1', name: '张销售', wecomUserid: 'zs' },
          user: {
            id: 'u1',
            username: 'lin',
            email: null,
            openid: 'wx_1',
            unionid: 'u_union',
            phone: '13800138000',
            avatar: null,
            nickname: '林小美',
            pointsBalance: 320,
            totalPaidFen: 128000,
            cycleGrowthValue: 600,
            lifetimeGrowthValue: 1800,
            currentCycleEndAt: new Date('2027-06-01T00:00:00Z'),
            lastLoginAt: new Date('2026-12-21T00:00:00Z'),
            createdAt: new Date('2026-10-01T00:00:00Z'),
            level: { id: 'lv1', name: '金卡会员', icon: null },
          },
        })),
      },
      channelBinding: {
        findFirst: vi.fn(async () => ({
          id: 'b1',
          source: 'WECOM_ADD',
          createdAt: new Date('2026-11-01T00:00:00Z'),
          storeId: 's1',
          storeStaffId: 'st1',
          store: { id: 's1', name: '滨江店', externalId: 9001 },
          storeStaff: {
            id: 'st1',
            name: '李美容师',
            phone: '13900001111',
            employeeId: 'e2',
            employee: { id: 'e2', name: '李美容师', wecomUserid: 'li' },
          },
        })),
      },
    });

    const res = await caller.getOne({ id: 'c1' });
    expect(res.mergeStatus).toBe('MERGED');
    expect(res.ownerName).toBe('张销售');
    expect(res.advisorStaffName).toBe('李美容师');
    expect(res.advisorStoreName).toBe('滨江店');
    expect(res.level?.name).toBe('金卡会员');
    expect(res.counts).toMatchObject({ orders: 2, coupons: 1, memories: 3, sessions: 4 });
  });

  it('支持 u_<userId> 前缀访问纯小程序用户（USER_ONLY）', async () => {
    const caller = createDetailCaller({
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u99',
          username: 'mini_user',
          email: null,
          openid: 'wx_99',
          unionid: null,
          phone: '13700000000',
          avatar: null,
          nickname: '纯小程序顾客',
          pointsBalance: 50,
          totalPaidFen: 0,
          cycleGrowthValue: 0,
          lifetimeGrowthValue: 0,
          currentCycleEndAt: new Date('2027-01-01T00:00:00Z'),
          lastLoginAt: null,
          createdAt: new Date('2026-12-01T00:00:00Z'),
          level: null,
        })),
      },
    });

    const res = await caller.getOne({ id: 'u_u99' });
    expect(res.id).toBe('u_u99');
    expect(res.mergeStatus).toBe('USER_ONLY');
    expect(res.userId).toBe('u99');
    expect(res.contactId).toBeNull();
  });

  it('查无此客户时抛出 NotFound', async () => {
    const caller = createDetailCaller();
    await expect(caller.getOne({ id: 'missing_id' })).rejects.toThrow();
  });
});
