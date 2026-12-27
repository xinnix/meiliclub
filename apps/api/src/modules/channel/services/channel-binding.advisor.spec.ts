import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelBindingService } from './channel-binding.service';

/**
 * 管理端「专属顾问」只读口径（item 123）：
 * - 主展示口径 = ChannelBinding.status=ACTIVE 且 storeStaffId 非空（企微活码加好友写入）
 * - REPLACED / ENDED 不进下挂名单
 * - 未配对 Employee 的 StoreStaff 也出现在汇总里（wecomPaired=false）
 * - 并列展示归属销售 Contact.ownerEmployeeId，不一致给 ownerMismatch 标记
 */

const NOW = new Date('2026-12-20T08:00:00Z');

interface StaffSeed {
  id: string;
  name: string;
  phone?: string | null;
  isActive?: boolean;
  employeeId?: string | null;
  store?: { id: string; name: string } | null;
  employee?: { id: string; name: string; wecomUserid: string } | null;
  updatedAt?: Date;
}

interface BindingSeed {
  id: string;
  userId: string;
  storeId: string | null;
  storeStaffId: string | null;
  status: 'ACTIVE' | 'REPLACED' | 'ENDED';
  source: string;
  createdAt: Date;
  store?: { id: string; name: string } | null;
  user?: {
    id: string;
    username: string | null;
    nickname: string | null;
    phone: string | null;
    avatar: string | null;
  };
}

interface ContactSeed {
  userId: string;
  ownerEmployeeId: string | null;
  lastActiveAt: Date;
  nickname?: string | null;
  phone?: string | null;
  owner?: { id: string; name: string } | null;
}

function createCtx(seed: {
  staff: StaffSeed[];
  bindings?: BindingSeed[];
  contacts?: ContactSeed[];
}) {
  const staffRows = seed.staff.map((s) => ({
    phone: null,
    isActive: true,
    employeeId: s.employee?.id ?? null,
    store: null,
    employee: null,
    updatedAt: NOW,
    ...s,
  }));
  const bindingRows = seed.bindings ?? [];
  const contactRows = seed.contacts ?? [];

  const storeStaff = {
    findMany: vi.fn(async (args: any) => {
      const where = args?.where ?? {};
      let rows = staffRows.filter(
        (s) => where.isActive === undefined || s.isActive === where.isActive,
      );
      if (where.OR) {
        rows = rows.filter((s) =>
          where.OR.some((cond: any) => {
            if (cond.name?.contains) return s.name.includes(cond.name.contains);
            if (cond.employee?.name?.contains)
              return (s.employee?.name ?? '').includes(cond.employee.name.contains);
            if (cond.employee?.wecomUserid?.contains)
              return (s.employee?.wecomUserid ?? '').includes(cond.employee.wecomUserid.contains);
            return false;
          }),
        );
      }
      return rows;
    }),
    findFirst: vi.fn(async (args: any) => {
      const where = args?.where ?? {};
      const hit = staffRows.find(
        (s) =>
          (where.employeeId === undefined || s.employeeId === where.employeeId) &&
          (where.isActive === undefined || s.isActive === where.isActive),
      );
      return hit ? { id: hit.id } : null;
    }),
    findUnique: vi.fn(async (args: any) => {
      const hit = staffRows.find((s) => s.id === args?.where?.id);
      return hit ?? null;
    }),
  };

  const matchesBinding = (row: BindingSeed, where: any) => {
    if (where.status && row.status !== where.status) return false;
    if (where.storeStaffId) {
      if (typeof where.storeStaffId === 'string') {
        if (row.storeStaffId !== where.storeStaffId) return false;
      } else if (where.storeStaffId.in) {
        if (!row.storeStaffId || !where.storeStaffId.in.includes(row.storeStaffId)) return false;
      }
    }
    if (where.user?.OR) {
      const user = row.user;
      return where.user.OR.some((cond: any) => {
        if (cond.nickname?.contains) return (user?.nickname ?? '').includes(cond.nickname.contains);
        if (cond.username?.contains) return (user?.username ?? '').includes(cond.username.contains);
        if (cond.phone?.contains) return (user?.phone ?? '').includes(cond.phone.contains);
        return false;
      });
    }
    return true;
  };

  const channelBinding = {
    findMany: vi.fn(async (args: any) => {
      const rows = bindingRows
        .filter((b) => matchesBinding(b, args?.where ?? {}))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const sliced =
        args?.skip !== undefined || args?.take !== undefined
          ? rows.slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? rows.length))
          : rows;
      return sliced.map((b) => ({
        ...b,
        store: b.store ?? null,
        user: b.user ?? null,
        storeStaffId: b.storeStaffId,
      }));
    }),
    count: vi.fn(
      async (args: any) => bindingRows.filter((b) => matchesBinding(b, args?.where ?? {})).length,
    ),
  };

  const contact = {
    findMany: vi.fn(async (args: any) => {
      const ids: string[] = args?.where?.userId?.in ?? [];
      return contactRows
        .filter((c) => ids.includes(c.userId))
        .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
    }),
  };

  const prisma: any = { storeStaff, channelBinding, contact };
  const events = { emit: vi.fn(async () => ({})) };
  const service = new ChannelBindingService(prisma, events as any);
  return { service, prisma, storeStaff, channelBinding, contact };
}

const staff = (over: Partial<StaffSeed> & { id: string; name: string }): StaffSeed => ({
  isActive: true,
  phone: null,
  store: null,
  employee: null,
  ...over,
});

const binding = (
  over: Partial<BindingSeed> & { id: string; userId: string; storeStaffId: string },
): BindingSeed => ({
  storeId: 's1',
  status: 'ACTIVE',
  source: 'WECOM_ADD',
  createdAt: NOW,
  store: { id: 's1', name: '门店一' },
  user: {
    id: over.userId,
    username: 'u1',
    nickname: '小明',
    phone: '13800000000',
    avatar: null,
  },
  ...over,
});

describe('ChannelBindingService.listAdvisorsWithCustomers', () => {
  it('只汇总 ACTIVE + storeStaffId 非空的绑定，REPLACED/ENDED 不进名单', async () => {
    const ctx = createCtx({
      staff: [
        staff({
          id: 'st1',
          name: '美容师甲',
          store: { id: 's1', name: '门店一' },
          employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
        }),
      ],
      bindings: [
        binding({ id: 'b1', userId: 'u1', storeStaffId: 'st1', createdAt: new Date('2026-12-01') }),
        binding({
          id: 'b2',
          userId: 'u2',
          storeStaffId: 'st1',
          storeId: 's2',
          store: { id: 's2', name: '门店二' },
          createdAt: new Date('2026-12-10'),
        }),
        binding({
          id: 'b3',
          userId: 'u3',
          storeStaffId: 'st1',
          status: 'REPLACED',
          createdAt: new Date('2026-12-15'),
        }),
        binding({
          id: 'b4',
          userId: 'u4',
          storeStaffId: 'st1',
          status: 'ENDED',
          createdAt: new Date('2026-12-16'),
        }),
      ],
    });

    const res = await ctx.service.listAdvisorsWithCustomers({ page: 1, pageSize: 10 });

    expect(ctx.channelBinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'ACTIVE', storeStaffId: { in: ['st1'] } },
      }),
    );
    expect(res.total).toBe(1);
    const row = res.items[0];
    expect(row.storeStaffId).toBe('st1');
    expect(row.staffName).toBe('美容师甲');
    expect(row.employee).toEqual({ id: 'e1', name: '甲', wecomUserid: 'wx_jia' });
    expect(row.wecomPaired).toBe(true);
    expect(row.customerCount).toBe(2);
    expect(row.storeCount).toBe(2);
    expect(row.lastAddedAt).toEqual(new Date('2026-12-10'));
  });

  it('未配对 Employee 的 StoreStaff 也出现，employee 为空且 wecomPaired=false', async () => {
    const ctx = createCtx({
      staff: [
        staff({ id: 'st2', name: '美容师乙', store: { id: 's1', name: '门店一' } }),
        staff({
          id: 'st3',
          name: '美容师丙',
          employee: { id: 'e3', name: '丙', wecomUserid: 'wx_bing' },
        }),
      ],
      bindings: [binding({ id: 'b1', userId: 'u1', storeStaffId: 'st3' })],
    });

    const res = await ctx.service.listAdvisorsWithCustomers({ page: 1, pageSize: 10 });

    expect(res.items).toHaveLength(2);
    const unpaired = res.items.find((r) => r.storeStaffId === 'st2')!;
    expect(unpaired.employee).toBeNull();
    expect(unpaired.wecomPaired).toBe(false);
    expect(unpaired.customerCount).toBe(0);
    expect(unpaired.lastAddedAt).toBeNull();
    // 下挂数多的排前
    expect(res.items[0].storeStaffId).toBe('st3');
  });

  it('支持 search（美容师姓名 / 配对企微成员）与分页结构', async () => {
    const ctx = createCtx({
      staff: [
        staff({
          id: 'st1',
          name: '张三',
          employee: { id: 'e1', name: '张三企微', wecomUserid: 'wx_zhang' },
        }),
        staff({ id: 'st2', name: '李四' }),
        staff({ id: 'st3', name: '王五' }),
      ],
    });

    const searched = await ctx.service.listAdvisorsWithCustomers({ search: '李四' });
    expect(searched.items.map((r) => r.storeStaffId)).toEqual(['st2']);
    expect(searched.total).toBe(1);

    const paged = await ctx.service.listAdvisorsWithCustomers({ page: 2, pageSize: 2 });
    expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 2, totalPages: 2 });
    expect(paged.items).toHaveLength(1);
  });
});

describe('ChannelBindingService.advisorCustomers', () => {
  it('返回下挂用户名单：ACTIVE 绑定、归属销售与不一致标记、最近活跃', async () => {
    const lastActive = new Date('2026-12-19T10:00:00Z');
    const ctx = createCtx({
      staff: [
        staff({
          id: 'st1',
          name: '美容师甲',
          employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
        }),
      ],
      bindings: [
        binding({
          id: 'b1',
          userId: 'u1',
          storeStaffId: 'st1',
          createdAt: new Date('2026-12-01T00:00:00Z'),
          user: {
            id: 'u1',
            username: 'alice',
            nickname: '小爱',
            phone: '13811111111',
            avatar: null,
          },
        }),
        binding({
          id: 'b2',
          userId: 'u2',
          storeStaffId: 'st1',
          createdAt: new Date('2026-12-02T00:00:00Z'),
          user: {
            id: 'u2',
            username: 'bob',
            nickname: '小波',
            phone: '13822222222',
            avatar: null,
          },
        }),
        binding({
          id: 'b3',
          userId: 'u3',
          storeStaffId: 'st1',
          status: 'REPLACED',
          createdAt: new Date('2026-12-03T00:00:00Z'),
        }),
        binding({
          id: 'b4',
          userId: 'u4',
          storeStaffId: 'st1',
          status: 'ENDED',
          createdAt: new Date('2026-12-04T00:00:00Z'),
        }),
      ],
      contacts: [
        {
          userId: 'u1',
          ownerEmployeeId: 'e1',
          lastActiveAt: lastActive,
          owner: { id: 'e1', name: '甲' },
        },
        {
          userId: 'u2',
          ownerEmployeeId: 'e_other',
          lastActiveAt: new Date('2026-12-18T10:00:00Z'),
          owner: { id: 'e_other', name: '改派销售' },
        },
      ],
    });

    const res = await ctx.service.advisorCustomers({ storeStaffId: 'st1', page: 1, pageSize: 10 });

    expect(res.total).toBe(2);
    expect(res.staff).toMatchObject({
      storeStaffId: 'st1',
      staffName: '美容师甲',
      wecomPaired: true,
      employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
    });
    expect(res.items.map((i) => i.bindingId)).toEqual(['b2', 'b1']);

    const consistent = res.items.find((i) => i.bindingId === 'b1')!;
    expect(consistent).toMatchObject({
      nickname: '小爱',
      username: 'alice',
      phone: '13811111111',
      boundAt: new Date('2026-12-01T00:00:00Z'),
      source: 'WECOM_ADD',
      wecomPaired: true,
      ownerEmployeeId: 'e1',
      ownerName: '甲',
      ownerConsistent: true,
      ownerMismatch: false,
      lastActiveAt: lastActive,
    });
    expect(consistent.store).toEqual({ id: 's1', name: '门店一' });

    const mismatch = res.items.find((i) => i.bindingId === 'b2')!;
    expect(mismatch).toMatchObject({
      ownerEmployeeId: 'e_other',
      ownerName: '改派销售',
      ownerConsistent: false,
      ownerMismatch: true,
    });
  });

  it('返回 contactNickname / contactPhone：同用户多条 Contact 取最近活跃的非空有效值', async () => {
    const ctx = createCtx({
      staff: [staff({ id: 'st1', name: '美容师甲' })],
      bindings: [
        binding({
          id: 'b1',
          userId: 'u1',
          storeStaffId: 'st1',
          user: {
            id: 'u1',
            username: 'wx_oIyFf7abcdef',
            nickname: null,
            phone: null,
            avatar: null,
          },
        }),
        binding({
          id: 'b2',
          userId: 'u2',
          storeStaffId: 'st1',
          user: {
            id: 'u2',
            username: 'alice',
            nickname: '小爱',
            phone: '13811111111',
            avatar: null,
          },
        }),
      ],
      contacts: [
        {
          userId: 'u1',
          ownerEmployeeId: 'e1',
          lastActiveAt: new Date('2026-12-19T10:00:00Z'),
          nickname: null,
          phone: null,
        },
        {
          userId: 'u1',
          ownerEmployeeId: 'e1',
          lastActiveAt: new Date('2026-12-18T10:00:00Z'),
          nickname: '企微小美',
          phone: '13912345678',
        },
        {
          userId: 'u2',
          ownerEmployeeId: 'e1',
          lastActiveAt: new Date('2026-12-17T10:00:00Z'),
          nickname: '企微昵称',
          phone: '13999999999',
        },
      ],
    });

    const res = await ctx.service.advisorCustomers({ storeStaffId: 'st1', page: 1, pageSize: 10 });

    const u1 = res.items.find((i) => i.userId === 'u1')!;
    expect(u1).toMatchObject({
      nickname: null,
      phone: null,
      contactNickname: '企微小美',
      contactPhone: '13912345678',
    });
    const u2 = res.items.find((i) => i.userId === 'u2')!;
    expect(u2).toMatchObject({
      nickname: '小爱',
      phone: '13811111111',
      contactNickname: '企微昵称',
      contactPhone: '13999999999',
    });
    const contactQuery = ctx.contact.findMany.mock.calls[0][0];
    expect(contactQuery.select).toMatchObject({ nickname: true, phone: true });
  });

  it('员工未配对 StoreStaff：返回空名单且 staff=null', async () => {
    const ctx = createCtx({ staff: [] });

    const res = await ctx.service.advisorCustomers({ employeeId: 'e_none' });

    expect(res).toEqual({ staff: null, items: [], total: 0, page: 1, pageSize: 10, totalPages: 0 });
  });

  it('按 employeeId 找到配对 StoreStaff 并查名单', async () => {
    const ctx = createCtx({
      staff: [
        staff({
          id: 'st2',
          name: '配对美容师',
          employee: { id: 'e2', name: '乙', wecomUserid: 'wx_yi' },
        }),
      ],
      bindings: [binding({ id: 'b1', userId: 'u1', storeStaffId: 'st2' })],
    });

    const res = await ctx.service.advisorCustomers({ employeeId: 'e2' });

    expect(res.staff?.storeStaffId).toBe('st2');
    expect(res.items).toHaveLength(1);
    expect(res.items[0].ownerEmployeeId).toBeNull();
    expect(res.items[0].ownerConsistent).toBe(false);
    expect(res.items[0].ownerMismatch).toBe(false);
  });

  it('美容师未配对企微成员：wecomPaired=false，归属不一致不误报', async () => {
    const ctx = createCtx({
      staff: [staff({ id: 'st3', name: '未配对美容师' })],
      bindings: [binding({ id: 'b1', userId: 'u1', storeStaffId: 'st3' })],
      contacts: [
        {
          userId: 'u1',
          ownerEmployeeId: 'e_other',
          lastActiveAt: NOW,
          owner: { id: 'e_other', name: '销售' },
        },
      ],
    });

    const res = await ctx.service.advisorCustomers({ storeStaffId: 'st3' });

    expect(res.staff?.wecomPaired).toBe(false);
    expect(res.items[0].staffEmployee).toBeNull();
    expect(res.items[0].wecomPaired).toBe(false);
    expect(res.items[0].ownerMismatch).toBe(true);
  });

  it('未知 storeStaffId 抛 404 业务异常', async () => {
    const ctx = createCtx({ staff: [] });

    await expect(
      ctx.service.advisorCustomers({ storeStaffId: 'st_missing' }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
