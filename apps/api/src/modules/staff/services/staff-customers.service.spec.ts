import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StaffCustomerListQuerySchema } from '@meiliclub/shared';
import {
  buildItemSummary,
  buildSearchWhere,
  StaffCustomersService,
} from './staff-customers.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M3-C 员工端顾客面单测：列表打码与搜索（尾号/昵称）、详情分区、拨号审计（不落明文）、
 * 记忆直落/TABOO 提示/AI 待确认流（确认+删除限本人）。Prisma 按 staff 模块既有 spec 范式 mock。
 */
function customerUser(partial: Record<string, unknown> = {}) {
  return {
    id: 'u_1',
    nickname: '王女士',
    phone: '13800001111',
    pointsBalance: 320,
    levelId: 'lvl_gold',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...partial,
  };
}

const STAFF: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE',
  dealerId: 3,
  name: '张小丽',
  identities: [],
};

describe('buildSearchWhere（搜索条件纯函数）', () => {
  it('纯数字按手机尾号 endsWith，同时匹配 User 与 Contact 手机号', () => {
    expect(buildSearchWhere('1111')).toEqual({
      OR: [
        { phone: { endsWith: '1111' } },
        { contacts: { some: { phone: { endsWith: '1111' } } } },
      ],
    });
  });
  it('其余按昵称模糊，同时匹配 User 与 Contact 昵称', () => {
    expect(buildSearchWhere('王')).toEqual({
      OR: [
        { nickname: { contains: '王' } },
        { contacts: { some: { nickname: { contains: '王' } } } },
      ],
    });
  });
  it('空白等价无搜索', () => {
    expect(buildSearchWhere('  ')).toEqual({});
    expect(buildSearchWhere(undefined)).toEqual({});
  });
});

describe('buildItemSummary（商品摘要）', () => {
  it('明细优先「A ×2、B ×1」；无明细回落订单商品名', () => {
    expect(
      buildItemSummary(
        [
          { quantity: 2, product: { name: '精华液' } },
          { quantity: 1, product: { name: '面膜' } },
        ],
        null,
      ),
    ).toBe('精华液 ×2、面膜 ×1');
    expect(buildItemSummary([], '洁面乳')).toBe('洁面乳');
  });
});

describe('StaffCustomersService 顾客面（M3-C）', () => {
  function setup(
    over: {
      scopeUserIds?: string[] | null;
      users?: any[];
      userDetail?: any | null;
      taskHit?: { id: string } | null;
      contact?: { userId: string | null } | null;
      contacts?: any[];
    } = {},
  ) {
    const prisma = {
      user: {
        findMany: vi.fn().mockResolvedValue(over.users ?? []),
        count: vi.fn(async () => (over.users ?? []).length),
        findUnique: vi.fn(async () => over.userDetail ?? null),
      },
      channelBinding: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => null),
      },
      order: {
        groupBy: vi.fn(async () => []),
        findMany: vi.fn(async () => []),
      },
      coupon: { findMany: vi.fn(async () => []) },
      skinReport: { findFirst: vi.fn(async () => null) },
      contact: {
        findMany: vi.fn(async () => over.contacts ?? []),
        findUnique: vi.fn(async () => over.contact ?? null),
      },
      contactMemory: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => null) },
      copilotTask: {
        findFirst: vi.fn(async () => over.taskHit ?? null),
        findMany: vi.fn(async () => []),
      },
      staffAgentAction: { updateMany: vi.fn(async () => ({ count: 1 })) },
    };
    const scope: any = {
      resolveListScope: vi.fn(async () => ({ userIds: over.scopeUserIds ?? null })),
      assertDetailAccess: vi.fn(async () => undefined),
    };
    const taskScope: any = {
      build: vi.fn(() => ({ surface: 'STAFFAPP' })),
      with: vi.fn((_, e = {}) => ({ surface: 'STAFFAPP', ...e })),
    };
    const memories: any = {
      listInjectableForUser: vi.fn(async () => []),
      upsertForUser: vi.fn(async (input: any) => ({
        id: 'mem_1',
        type: input.type,
        subject: input.subject,
        content: input.content,
        sourceType: 'staffapp',
        status: input.status,
        createdAt: new Date('2026-12-08T00:00:00Z'),
      })),
      confirm: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    };
    const monoClient: any = { queryCustomerActivity: vi.fn(async () => ({ rows: [] })) };
    const audit: any = { recordRun: vi.fn(async () => 'run_1') };
    const service = new StaffCustomersService(
      prisma as any,
      scope,
      taskScope,
      memories,
      monoClient,
      audit,
    );
    return { service, prisma, scope, taskScope, memories, monoClient, audit };
  }

  it('列表：范围白名单进 where，手机号只出打码形态（红线）', async () => {
    const { service, prisma } = setup({ scopeUserIds: ['u_1'], users: [customerUser()] });
    const res = await service.list(STAFF, StaffCustomerListQuerySchema.parse({}));
    expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ['u_1'] } });
    expect(res.data[0]).toMatchObject({
      id: 'u_1',
      phoneMasked: '138****1111',
      pointsBalance: 320,
    });
    expect(JSON.stringify(res)).not.toContain('13800001111');
  });

  it('HQ 全量（where 不含 id 白名单）+ 尾号搜索（同时匹配 Contact 手机号）', async () => {
    const { service, prisma } = setup({ scopeUserIds: null, users: [] });
    await service.list(STAFF, StaffCustomerListQuerySchema.parse({ search: '1111' }));
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      deletedAt: null,
      OR: [
        { phone: { endsWith: '1111' } },
        { contacts: { some: { phone: { endsWith: '1111' } } } },
      ],
    });
  });

  it('列表：User 昵称/手机号为空时回退 Contact（多条取最新非空），仅出打码手机号', async () => {
    const { service, prisma } = setup({
      scopeUserIds: ['u_1'],
      users: [
        customerUser({
          id: 'u_1',
          nickname: null,
          phone: null,
        }),
      ],
      contacts: [
        { userId: 'u_1', nickname: null, phone: null },
        { userId: 'u_1', nickname: '企微小美', phone: '13912345678' },
      ],
    });
    const res = await service.list(STAFF, StaffCustomerListQuerySchema.parse({}));
    expect(prisma.contact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['u_1'] } },
        orderBy: { lastActiveAt: 'desc' },
      }),
    );
    expect(res.data[0]).toMatchObject({
      id: 'u_1',
      nickname: '企微小美',
      phoneMasked: '139****5678',
    });
    expect(JSON.stringify(res)).not.toContain('13912345678');
  });

  it('列表：User 昵称/手机号优先；两者都空时 nickname 保持 null 语义', async () => {
    const { service } = setup({
      scopeUserIds: ['u_1', 'u_2'],
      users: [
        customerUser({ id: 'u_1', nickname: '王女士', phone: '13800001111' }),
        customerUser({ id: 'u_2', nickname: null, phone: null }),
      ],
      contacts: [
        { userId: 'u_1', nickname: '企微昵称', phone: '13999999999' },
        { userId: 'u_2', nickname: null, phone: null },
      ],
    });
    const res = await service.list(STAFF, StaffCustomerListQuerySchema.parse({}));
    const u1 = res.data.find((r) => r.id === 'u_1')!;
    const u2 = res.data.find((r) => r.id === 'u_2')!;
    expect(u1).toMatchObject({ nickname: '王女士', phoneMasked: '138****1111' });
    expect(u2).toMatchObject({ nickname: null, phoneMasked: null });
  });

  it('列表搜索：昵称匹配同时带入 Contact 条件，范围白名单保持不变', async () => {
    const { service, prisma } = setup({ scopeUserIds: ['u_1'], users: [] });
    await service.list(STAFF, StaffCustomerListQuerySchema.parse({ search: '小美' }));
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      deletedAt: null,
      id: { in: ['u_1'] },
      OR: [
        { nickname: { contains: '小美' } },
        { contacts: { some: { nickname: { contains: '小美' } } } },
      ],
    });
  });

  it('详情：昵称/手机号回退 Contact 并打码', async () => {
    const { service } = setup({
      userDetail: {
        ...customerUser({ nickname: null, phone: null }),
        level: null,
      },
      contacts: [
        { id: 'c_1', nickname: null, phone: null },
        { id: 'c_2', nickname: '企微小美', phone: '13912345678' },
      ],
    });
    const detail = await service.detail(STAFF, 'u_1');
    expect(detail.profile).toMatchObject({
      nickname: '企微小美',
      phoneMasked: '139****5678',
    });
    expect(detail.contactLinked).toBe(true);
    expect(JSON.stringify(detail)).not.toContain('13912345678');
  });

  it('详情：分区齐全，skinSummary 绝不含 photoUrl，itemcode 透传 mono 行', async () => {
    const { service, prisma, monoClient } = setup({
      userDetail: {
        ...customerUser(),
        level: { name: '黄金' },
      },
    });
    prisma.channelBinding.findFirst.mockResolvedValueOnce({
      createdAt: new Date('2026-06-01T00:00:00Z'),
      store: { name: '滨江店' },
      storeStaff: { name: '小美' },
    });
    prisma.order.findMany.mockResolvedValueOnce([
      {
        id: 'o_1',
        orderNo: 'NO123',
        status: 'PAID',
        totalAmountFen: 9900,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        product: { name: '洁面乳' },
        items: [],
      },
    ]);
    prisma.coupon.findMany.mockResolvedValueOnce([
      {
        status: 'REDEEMED',
        redeemedAt: new Date('2026-12-02T00:00:00Z'),
        template: { name: '到店护理券' },
        claimedStore: { name: '滨江店' },
      },
    ]);
    prisma.skinReport.findFirst.mockResolvedValueOnce({
      reportedAt: new Date('2026-11-01T00:00:00Z'),
      skinType: '干性',
      concerns: ['缺水干燥'],
      summary: '肤质偏干，注意保湿',
    });
    prisma.contact.findMany.mockResolvedValueOnce([{ id: 'c_1' }]);
    prisma.contactMemory.findMany.mockResolvedValueOnce([
      {
        id: 'mem_9',
        type: 'TABOO',
        subject: '过敏原',
        content: '对山椒素过敏',
        sourceType: 'profile_run',
        status: 'ACTIVE',
        createdAt: new Date('2026-11-02T00:00:00Z'),
      },
    ]);
    prisma.copilotTask.findMany.mockResolvedValueOnce([
      {
        id: 't_1',
        taskType: 'NEW_CUSTOMER_VISIT',
        title: '新客回访',
        status: 'PENDING',
        createdAt: new Date('2026-12-03T00:00:00Z'),
      },
    ]);
    monoClient.queryCustomerActivity.mockResolvedValueOnce({
      rows: [
        {
          kind: 'sold',
          codeValue: 'SECRET',
          productName: '精华液',
          dealerName: '滨江店',
          soldAt: '2026-12-05T00:00:00Z',
          points: null,
          channel: null,
          returnStatus: 0,
        },
      ],
    });

    const detail = await service.detail(STAFF, 'u_1');
    expect(detail.profile).toMatchObject({
      levelName: '黄金',
      phoneMasked: '138****1111',
      boundStoreName: '滨江店',
      boundBeauticianName: '小美',
      boundAt: '2026-06-01T00:00:00.000Z',
    });
    expect(detail.recentOrders[0]).toMatchObject({
      orderNo: 'NO123',
      statusLabel: '已支付',
      paidFen: 9900,
      itemSummary: '洁面乳',
    });
    expect(detail.coupons[0]).toMatchObject({
      title: '到店护理券',
      statusLabel: '已使用',
      storeName: '滨江店',
    });
    expect(detail.skinSummary).toEqual({
      reportDate: '2026-11-01T00:00:00.000Z',
      skinType: '干性',
      concerns: ['缺水干燥'],
      summary: '肤质偏干，注意保湿',
    });
    expect(detail.memories[0]).toMatchObject({ subject: '过敏原', status: '生效中' });
    expect(detail.tasks[0]).toMatchObject({ taskType: 'NEW_CUSTOMER_VISIT', status: 'PENDING' });
    // 码记录：mono 行出口只留四字段，codeValue 不透出
    expect(detail.itemcode).toEqual([
      { kind: 'sold', soldAt: '2026-12-05T00:00:00Z', productName: '精华液', dealerName: '滨江店' },
    ]);
    expect(detail.contactLinked).toBe(true);
    expect(JSON.stringify(detail)).not.toContain('SECRET');
    expect(JSON.stringify(detail)).not.toContain('photoUrl');
  });

  it('详情：externalUserId 取 Contact 非空 externalUserId；无 Contact/未绑定 → null', async () => {
    const { service } = setup({
      userDetail: { ...customerUser(), level: null },
      contacts: [
        { id: 'c_1', nickname: null, phone: null, externalUserId: null },
        { id: 'c_2', nickname: null, phone: null, externalUserId: 'wm_ext_1' },
      ],
    });
    expect((await service.detail(STAFF, 'u_1')).externalUserId).toBe('wm_ext_1');

    const { service: s2 } = setup({
      userDetail: { ...customerUser(), level: null },
      contacts: [{ id: 'c_1', nickname: null, phone: null, externalUserId: null }],
    });
    expect((await s2.detail(STAFF, 'u_1')).externalUserId).toBeNull();

    const { service: s3 } = setup({
      userDetail: { ...customerUser(), level: null },
      contacts: [],
    });
    expect((await s3.detail(STAFF, 'u_1')).externalUserId).toBeNull();
  });

  it('externalUserId 解析：命中 Contact → 校验范围 → 返回 userId', async () => {
    const { service, prisma, scope } = setup({ contact: { userId: 'u_1' } });
    const res = await service.resolveByExternalUserId(STAFF, 'wm_ext_1');
    expect(prisma.contact.findUnique).toHaveBeenCalledWith({
      where: { externalUserId: 'wm_ext_1' },
      select: { userId: true },
    });
    expect(scope.assertDetailAccess).toHaveBeenCalledWith(STAFF, 'u_1');
    expect(res).toEqual({ userId: 'u_1' });
  });

  it('externalUserId 解析：Contact 不存在 / userId 为空 → 404', async () => {
    const { service: s1, scope: scope1 } = setup({ contact: null });
    await expect(s1.resolveByExternalUserId(STAFF, 'wm_missing')).rejects.toThrow(
      NotFoundException,
    );
    expect(scope1.assertDetailAccess).not.toHaveBeenCalled();

    const { service: s2, scope: scope2 } = setup({ contact: { userId: null } });
    await expect(s2.resolveByExternalUserId(STAFF, 'wm_unlinked')).rejects.toThrow(
      NotFoundException,
    );
    expect(scope2.assertDetailAccess).not.toHaveBeenCalled();
  });

  it('externalUserId 解析：范围外 404（assertDetailAccess 抛错透传）', async () => {
    const { service, scope } = setup({ contact: { userId: 'u_out' } });
    scope.assertDetailAccess.mockRejectedValue(new NotFoundException('顾客不存在'));
    await expect(service.resolveByExternalUserId(STAFF, 'wm_ext_1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('详情：范围外 404（scope 服务抛 NotFoundException 直接透传）', async () => {
    const { service, scope } = setup();
    scope.assertDetailAccess.mockRejectedValue(new NotFoundException('顾客不存在'));
    await expect(service.detail(STAFF, 'u_out')).rejects.toThrow(NotFoundException);
  });

  it('拨号：范围内返真号 + 审计行 summary 不落明文号码', async () => {
    const { service, audit } = setup({ userDetail: customerUser() });
    const res = await service.dialPhone(STAFF, 'u_1');
    expect(res.phone).toBe('13800001111');
    expect(audit.recordRun).toHaveBeenCalled();
    const call = audit.recordRun.mock.calls[0][0];
    expect(call.sceneKey).toBe('staff_customer_phone');
    expect(JSON.stringify(call)).not.toContain('13800001111');
  });

  it('拨号：未授权手机号 400；范围外 404', async () => {
    const { service } = setup({ userDetail: customerUser({ phone: null }) });
    await expect(service.dialPhone(STAFF, 'u_1')).rejects.toThrow(BadRequestException);
    const { service: s2, scope } = setup();
    scope.assertDetailAccess.mockRejectedValue(new NotFoundException('顾客不存在'));
    await expect(s2.dialPhone(STAFF, 'u_out')).rejects.toThrow(NotFoundException);
  });

  it('手写记忆直落 ACTIVE + sourceRef=本人；TABOO 类带 cautionHint', async () => {
    const { service, memories } = setup();
    const res = await service.createMemory(STAFF, 'u_1', {
      type: 'TABOO',
      subject: '过敏原',
      content: '对山椒素过敏，外用含辣产品会红肿',
    });
    expect(res.cautionHint).toContain('过敏');
    expect(memories.upsertForUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u_1', status: 'ACTIVE', sourceRef: STAFF.accountId }),
    );
    const plain = await service.createMemory(STAFF, 'u_1', {
      type: 'PREFERENCE',
      content: '喜欢清爽质地',
    });
    expect(plain.cautionHint).toBeNull();
    expect(plain.memory.status).toBe('生效中'); // 出口已映射中文标签（前端禁直传 enum）
  });

  it('AI 记忆落待确认 + PENDING 审计动作；确认/删除限本人名下', async () => {
    const { service, memories, audit, prisma } = setup();
    const { memoryId } = await service.createAiMemory(STAFF, 'u_1', {
      type: 'PREFERENCE',
      content: '偏好夜间护理',
    });
    expect(memoryId).toBe('mem_1');
    expect(memories.upsertForUser).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'NEEDS_REVIEW' }),
    );
    const runArg = audit.recordRun.mock.calls[0][0];
    expect(runArg.sceneKey).toBe('staff_memory_save');
    expect(runArg.actions[0]).toMatchObject({ toolName: 'save_memory', status: 'PENDING' });

    // 确认：本人名下 staffapp 待确认行
    prisma.contactMemory.findUnique.mockResolvedValueOnce({
      id: 'mem_1',
      sourceType: 'staffapp',
      sourceRef: STAFF.accountId,
      status: 'NEEDS_REVIEW',
    });
    await service.confirmMemory(STAFF, 'mem_1');
    expect(memories.confirm).toHaveBeenCalledWith('mem_1');
    expect(prisma.staffAgentAction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ toolName: 'save_memory', status: 'PENDING' }),
        data: expect.objectContaining({ status: 'CONFIRMED' }),
      }),
    );
  });

  it('确认/删除：他人员工名下 / 非 staffapp 来源一律 404', async () => {
    const { service, prisma, memories } = setup();
    prisma.contactMemory.findUnique.mockResolvedValueOnce({
      id: 'mem_2',
      sourceType: 'staffapp',
      sourceRef: 'acc_other',
      status: 'NEEDS_REVIEW',
    });
    await expect(service.confirmMemory(STAFF, 'mem_2')).rejects.toThrow(NotFoundException);

    prisma.contactMemory.findUnique.mockResolvedValueOnce({
      id: 'mem_3',
      sourceType: 'profile_run',
      sourceRef: 'trigger:order_paid',
      status: 'ACTIVE',
    });
    await expect(service.deleteMemory(STAFF, 'mem_3')).rejects.toThrow(NotFoundException);
    expect(memories.remove).not.toHaveBeenCalled();
  });

  it('话术合规链路在 staff-tasks：工具 activityForTool 出口无码值无手机号', async () => {
    const { service, monoClient } = setup({ userDetail: customerUser() });
    monoClient.queryCustomerActivity.mockResolvedValueOnce({
      rows: [
        {
          kind: 'scan',
          codeValue: 'SECRET',
          productName: '面膜',
          dealerName: '滨江店',
          soldAt: '2026-12-06T00:00:00Z',
          points: 30,
          channel: 'member',
          returnStatus: null,
        },
      ],
    });
    const res = await service.activityForTool(STAFF, 'u_1');
    expect(res.rows[0]).toEqual({
      kind: 'scan',
      soldAt: '2026-12-06T00:00:00Z',
      productName: '面膜',
      dealerName: '滨江店',
    });
    expect(JSON.stringify(res)).not.toContain('SECRET');
    expect(JSON.stringify(res)).not.toContain('13800001111');
  });

  it('itemcode 通道故障降级 null，不阻塞详情', async () => {
    const { service, monoClient } = setup({
      userDetail: { ...customerUser(), level: null },
    });
    monoClient.queryCustomerActivity.mockRejectedValueOnce(new Error('timeout'));
    const detail = await service.detail(STAFF, 'u_1');
    expect(detail.itemcode).toBeNull();
    expect(detail.profile.nickname).toBe('王女士');
  });
});
