import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { ITEMCODE_EVENT_PAYLOAD_EXAMPLES, OUTBOX_EVENT_TYPES } from '@meiliclub/shared';
import { StaffTaskRulesService } from './staff-task-rules.service';
import { ItemcodeEventInboxService } from './itemcode-event-inbox.service';
import { StaffSessionService } from './staff-session.service';
import type { RuleEventInput } from './staff-task-rules.service';

/**
 * M3-R 顾客规则矩阵 + 停用即时失效（联调不依赖真实 DB，mock Prisma/EventService）：
 * - 首次核销 → 3 任务（新客 +1d / 售后 +2d / 复购 +45d），非首次 → 2 任务；
 * - 同事件多规则共存；三元唯一幂等（P2002 → SKIPPED）；
 * - phone→User 唯一解析挂 userId + 镜像；缺失/多匹配照建（无 userId）不镜像；
 * - 任务 payload 剥明文手机号（红线）；
 * - GUIDE 派单（guideExtId → staff_accounts guide 身份；匹配不到回落门店范围）；
 * - 发货跟进前置「顾客已绑定门店」门控；
 * - staff.deactivated 收件箱直处理：isActive=false + 清影子缓存 + exchange 拒绝。
 */

function setup(overrides: Record<string, any> = {}) {
  const created: any[] = [];
  const copilotTask = {
    create: vi.fn(async ({ data }: any) => {
      const row = { id: `task_${created.length + 1}`, ...data };
      created.push(row);
      return row;
    }),
    findFirst: vi.fn(async () => null),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const staffTaskRule = { findUnique: vi.fn(async (_args?: unknown) => null) };
  const user = {
    findUnique: vi.fn(async () => null),
    findMany: vi.fn(async () => [{ id: 'usr_1', nickname: '王女士', username: null }]),
  };
  const channelBinding = {
    findFirst: vi.fn(async () => ({
      userId: 'usr_1',
      storeId: 'store_1',
      storeStaffId: 'ss_1',
      storeStaff: { externalId: 77 },
      store: { id: 'store_1', externalId: 305, dealer: { externalId: 25 } },
    })),
  };
  const staffAccount = {
    findFirst: vi.fn(async (_args?: unknown) => ({ id: 'acct_guide_1' })),
  };
  const prisma: any = {
    copilotTask,
    staffTaskRule,
    user,
    channelBinding,
    staffAccount,
    ...overrides,
  };
  const eventService: any = { emit: vi.fn(async () => ({ id: 'evt_mall_1' })) };
  const service = new StaffTaskRulesService(prisma, eventService);
  return {
    service,
    copilotTask,
    staffTaskRule,
    user,
    channelBinding,
    staffAccount,
    eventService,
    created,
  };
}

function customerInput(
  type: string,
  over: { payload?: Record<string, unknown>; sourceId?: string; userId?: string } = {},
): RuleEventInput {
  return {
    type,
    sourceType: 'ITEMCODE_EVENT',
    sourceId: over.sourceId ?? 'evt_inbox_c1',
    // 浅拷贝：enrichCustomerEvent 会原地改 payload（绑定富化），不能让测试共享夹具对象互相污染
    payload: { ...(over.payload ?? ITEMCODE_EVENT_PAYLOAD_EXAMPLES[type]) } as never,
    userId: over.userId ?? null,
    occurredAt: new Date('2026-12-08T02:00:00.000Z'),
  };
}

describe('顾客规则矩阵（首次/非首次/多规则共存/幂等）', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('首次核销（phone 唯一解析）→ 两事件合计 3 任务：NEW_CUSTOMER_VISIT +1d / AFTERSALE_VISIT +2d / REPURCHASE_REMIND +45d', async () => {
    const { service, created, eventService } = setup();
    // mono 首次核销发两个事件（不同 eventId）：_first → 新客回访；points_claimed → 售后 + 复购
    await service.process(
      customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST, { sourceId: 'evt_inbox_cf' }),
    );
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));

    expect(created).toHaveLength(3);
    const byType = Object.fromEntries(created.map((t) => [t.taskType, t]));
    expect(Object.keys(byType).sort()).toEqual([
      'AFTERSALE_VISIT',
      'NEW_CUSTOMER_VISIT',
      'REPURCHASE_REMIND',
    ]);

    const day = 24 * 60 * 60 * 1000;
    expect(byType.NEW_CUSTOMER_VISIT.triggerAt.getTime()).toBe(
      new Date('2026-12-08T02:00:00.000Z').getTime() + 1 * day,
    );
    expect(byType.AFTERSALE_VISIT.triggerAt.getTime()).toBe(
      new Date('2026-12-08T02:00:00.000Z').getTime() + 2 * day,
    );
    expect(byType.REPURCHASE_REMIND.triggerAt.getTime()).toBe(
      new Date('2026-12-08T02:00:00.000Z').getTime() + 45 * day,
    );

    // phone 唯一解析 → userId 挂任务；两个入站事件各镜像一次进 events 流
    for (const task of created) {
      expect(task.userId).toBe('usr_1');
    }
    expect(eventService.emit).toHaveBeenCalledTimes(2);
    for (const call of eventService.emit.mock.calls) {
      expect(call[0].userId).toBe('usr_1');
    }
  });

  it('非首次核销 → 2 任务（无新客回访）；同事件多规则共存', async () => {
    const { service, created } = setup();
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));
    expect(created.map((t) => t.taskType).sort()).toEqual(['AFTERSALE_VISIT', 'REPURCHASE_REMIND']);
  });

  it('phone 多匹配不猜：照建任务但无 userId、镜像跳过', async () => {
    const { service, created, user, eventService } = setup();
    user.findMany.mockResolvedValue([
      { id: 'usr_a', nickname: '甲', username: null },
      { id: 'usr_b', nickname: '乙', username: null },
    ]);
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));
    expect(created).toHaveLength(2);
    for (const task of created) expect(task.userId).toBeNull();
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it('phone 缺失：照建任务（无 userId）不镜像，无绑定时范围标记用码归属门店', async () => {
    const { service, created, eventService, channelBinding } = setup();
    channelBinding.findFirst.mockResolvedValue(null); // 无绑定 → 范围回落事件码归属
    const payload = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED],
    };
    delete (payload as Record<string, unknown>).phone;
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED, { payload }));
    expect(created).toHaveLength(2);
    expect(created.every((t) => t.userId === null)).toBe(true);
    expect(created.every((t) => t.dealerExternalId === 88)).toBe(true);
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it('同 eventId 重投幂等：三元唯一 P2002 → SKIPPED（同一事件已建任务）', async () => {
    const { service, copilotTask } = setup();
    copilotTask.create.mockImplementation(async () => {
      throw new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      });
    });
    copilotTask.findFirst.mockResolvedValue({ id: 'task_existing' });
    const out = await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));
    expect(out.action).toBe('SKIPPED');
    expect(out.reason).toContain('幂等');
  });

  it('任务 payload 剥明文手机号（红线），events 镜像仍存原载荷', async () => {
    const { service, created, eventService } = setup();
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST));
    for (const task of created) {
      expect(task.payload.phone).toBeUndefined();
      expect(task.payload.productName).toBeDefined();
    }
    // 镜像 payload 是原载荷（DB 可存）
    expect(eventService.emit.mock.calls[0][0].payload.phone).toBe('13800000000');
  });

  it('绑定富化：ACTIVE 绑定 → beauticianExternalId=77 + storeId + 绑定门店范围覆盖码归属', async () => {
    const { service, created } = setup();
    await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));
    const aftersale = created.find((t) => t.taskType === 'AFTERSALE_VISIT');
    expect(aftersale.beauticianExternalId).toBe(77);
    expect(aftersale.storeId).toBe('store_1');
    // 绑定门店 externalId=305 覆盖事件的码归属 88（顾客绑定门店是回访归属）
    expect(aftersale.dealerExternalId).toBe(305);
    expect(aftersale.dealerPath).toEqual([305]);
  });

  it('规则停用（DB 行 enabled=false）→ SKIPPED 且不建任务', async () => {
    const { service, created, staffTaskRule } = setup();
    staffTaskRule.findUnique.mockImplementation(async ({ where }: any) => {
      // 复合键 where：只停用售后回访这一条
      return where?.eventType_taskType?.taskType === 'AFTERSALE_VISIT' ? { enabled: false } : null;
    });
    const out = await service.process(customerInput(OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED));
    expect(created.map((t) => t.taskType)).toEqual(['REPURCHASE_REMIND']);
    expect(out.action).toBe('CREATE'); // 汇总返回有 CREATE 的一条
  });
});

describe('业绩回访 GUIDE 派单', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('guideExtId 匹配 staff_accounts guide 身份 → staffAccountId 派登记美导', async () => {
    const { service, created, staffAccount } = setup();
    staffAccount.findFirst.mockResolvedValue({ id: 'acct_g21' });
    await service.process(customerInput(OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED));
    expect(created).toHaveLength(1);
    expect(created[0].taskType).toBe('PERFORMANCE_VISIT');
    expect(created[0].staffAccountId).toBe('acct_g21');
    expect(created[0].beauticianExternalId).toBeNull();
    expect(created[0].triggerAt.getTime()).toBe(
      new Date('2026-12-08T02:00:00.000Z').getTime() + 3 * 24 * 60 * 60 * 1000,
    );
    // staffAccount 查询按 identities guide + extId 匹配
    const guideWhere = (staffAccount.findFirst.mock.calls[0] as unknown[])[0] as {
      where: { identities: unknown };
    };
    expect(guideWhere.where.identities).toEqual({
      array_contains: [{ type: 'guide', extId: 21 }],
    });
  });

  it('匹配不到 guide 会话 → 回落门店范围（staffAccountId 空、dealerExternalId=事件范围）', async () => {
    const { service, created, staffAccount } = setup();
    staffAccount.findFirst.mockResolvedValue(null);
    await service.process(customerInput(OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED));
    expect(created[0].staffAccountId).toBeNull();
    expect(created[0].dealerExternalId).toBe(88);
    expect(created[0].dealerPath).toEqual([88]);
  });

  it('窗口到期 → PERFORMANCE_DEADLINE 任务 +0 延迟，payload 带 expiryDate，剥 guidePhone', async () => {
    const { service, created } = setup();
    await service.process(customerInput(OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING));
    expect(created[0].taskType).toBe('PERFORMANCE_DEADLINE');
    expect(created[0].triggerAt.getTime()).toBe(new Date('2026-12-08T02:00:00.000Z').getTime());
    expect(created[0].payload.expiryDate).toBe('2026-12-10');
    expect(created[0].payload.guidePhone).toBeUndefined();
    expect(created[0].payload.guideExtId).toBe(21);
  });
});

describe('测肤回访与发货跟进（本地事件）', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('测肤完成（userId 主体）→ SKIN_TEST_VISIT 派绑定美容师', async () => {
    const { service, created } = setup();
    const out = await service.process({
      type: 'behavior.skin_test_completed',
      sourceType: 'MALL_EVENT',
      sourceId: 'evt_mall_skin1',
      payload: { reportId: 'rpt_1', source: 'SOFT', skinType: '干性' } as never,
      userId: 'usr_1',
      occurredAt: new Date('2026-12-08T02:00:00.000Z'),
    });
    expect(out.action).toBe('CREATE');
    expect(created[0].taskType).toBe('SKIN_TEST_VISIT');
    expect(created[0].beauticianExternalId).toBe(77);
    expect(created[0].subjectRef).toBe('rpt_1');
    expect(created[0].userId).toBe('usr_1');
  });

  it('测肤完成但无绑定 → fallback 门店范围（beauticianExternalId 空）', async () => {
    const { service, created, channelBinding } = setup();
    channelBinding.findFirst.mockResolvedValue(null);
    await service.process({
      type: 'behavior.skin_test_completed',
      sourceType: 'MALL_EVENT',
      sourceId: 'evt_mall_skin2',
      payload: { reportId: 'rpt_2', source: 'SOFT', skinType: '油性' } as never,
      userId: 'usr_1',
      occurredAt: new Date('2026-12-08T02:00:00.000Z'),
    });
    expect(created[0].beauticianExternalId).toBeNull();
    expect(created[0].dealerExternalId).toBeNull(); // 无绑定无范围 → 只挂 userId
  });

  it('发货跟进：有绑定 → SHIPMENT_FOLLOWUP +1d；无绑定 → SKIPPED（前置门控）', async () => {
    const withBinding = setup();
    const out1 = await withBinding.service.process({
      type: 'order.shipped',
      sourceType: 'MALL_EVENT',
      sourceId: 'evt_mall_ship1',
      payload: { orderId: 'ord_1', orderNo: 'SO1', amountFen: 9900 } as never,
      userId: 'usr_1',
      occurredAt: new Date('2026-12-08T02:00:00.000Z'),
    });
    expect(out1.action).toBe('CREATE');
    expect(withBinding.created[0].taskType).toBe('SHIPMENT_FOLLOWUP');
    expect(withBinding.created[0].triggerAt.getTime()).toBe(
      new Date('2026-12-08T02:00:00.000Z').getTime() + 24 * 60 * 60 * 1000,
    );

    const noBinding = setup();
    noBinding.channelBinding.findFirst.mockResolvedValue(null);
    const out2 = await noBinding.service.process({
      type: 'order.shipped',
      sourceType: 'MALL_EVENT',
      sourceId: 'evt_mall_ship2',
      payload: { orderId: 'ord_2', orderNo: 'SO2', amountFen: 9900 } as never,
      userId: 'usr_1',
      occurredAt: new Date('2026-12-08T02:00:00.000Z'),
    });
    expect(out2.action).toBe('SKIPPED');
    expect(out2.reason).toContain('未绑定门店');
  });
});

describe('staff.deactivated 即时失效（收件箱直处理 + exchange 拒绝）', () => {
  const buildInbox = (opts: { shadow?: any } = {}) => {
    const rows: any[] = [];
    const itemcodeEvent = {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `ev_${rows.length + 1}`, status: 'RECEIVED', processedAt: null, ...data };
        rows.push(row);
        return { id: row.id };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = rows.find((r) => r.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      }),
    };
    const staffAccount = {
      findUnique: vi.fn(async (_args?: unknown) => opts.shadow ?? { id: 'acct_301' }),
      updateMany: vi.fn(async () => ({ count: 1 })),
      upsert: vi.fn(async ({ update }: any) => update as any),
    };
    const prisma: any = {
      itemcodeEvent,
      staffAccount,
      storeStaff: { updateMany: vi.fn(async () => ({ count: 1 })) },
      employee: {
        findMany: vi.fn(async () => []),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      liveCode: { findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) },
    };
    const rules: any = { process: vi.fn(async () => ({ action: 'CREATE', matched: true })) };
    const session: any = new StaffSessionService(
      prisma,
      { get: () => 'x' } as never,
      { isAvailable: () => false, setIfAbsent: vi.fn() } as never,
    );
    // 换真实 prisma 引用进 session（deactivate 用 staffAccount）
    (session as any).prisma = prisma;
    const inbox = new ItemcodeEventInboxService(
      prisma,
      rules,
      session,
      { creditFromEvent: vi.fn() } as never, // D5-A 员工积分服务（本 spec 不触达）
      { applyProjection: vi.fn() } as never, // P1 org.projection 服务（本 spec 不触达）
      { get: vi.fn(() => undefined) } as never, // 平台参数（本 spec 不触达清理远端调用）
      { getAccessToken: vi.fn(), delContactWay: vi.fn() } as never, // 企微 API（本 spec 不触达）
    );
    return { inbox, session, prisma, rows, staffAccount, rules };
  };

  const deactivationEvent = () => ({
    eventId: 'evt_deact_1',
    type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
    occurredAt: new Date().toISOString(),
    payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED],
  });

  beforeEach(() => vi.restoreAllMocks());

  it('直处理：不走规则表，staffExtId=301 置 isActive=false 且 PROCESSED', async () => {
    const { inbox, rows, staffAccount, rules } = buildInbox();
    const out = await inbox.receive(deactivationEvent());
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(staffAccount.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { staffExtId: 301 } }),
    );
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('无任何身份键（空载荷）→ DEAD_LETTER（终态 4xx，不重试）', async () => {
    const { inbox, rows } = buildInbox();
    const out = await inbox.receive({
      eventId: 'evt_deact_bad',
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload: { brandId: 1, phone: 'x' } as never,
    });
    expect(out.status).toBe('dead_letter');
    expect(rows[0].status).toBe('DEAD_LETTER');
  });

  it('无 staffExtId 新载荷（仅 personExtId）→ 跳过 StaffAccount 停用，仍 PROCESSED', async () => {
    const { inbox, staffAccount, rows } = buildInbox();
    const out = await inbox.receive({
      eventId: 'evt_deact_person',
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload: { brandId: 1, phone: 'x', personExtId: 501 } as never,
    });
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(staffAccount.updateMany).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('会话守卫：isActive=false 的影子行 → getSessionAccount 返回 null（401）', async () => {
    const { session } = buildInbox({
      shadow: {
        id: 'acct_301',
        staffExtId: 301,
        name: 'x',
        scope: 'SELF',
        dealerId: 1,
        dealerName: 'x',
        brandName: 'x',
        isActive: false,
      },
    });
    expect(await session.getSessionAccount('acct_301')).toBeNull();
  });

  it('exchange 停用拒绝：已标停用的 staffExtId 换票 401', async () => {
    const { session, staffAccount } = buildInbox();
    staffAccount.findUnique.mockImplementation(async ({ where }: any) => {
      if (where?.staffExtId != null) return { isActive: false };
      return { isActive: true };
    });
    await expect(session.exchange('not-a-ticket')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('死信重放：DEAD_LETTER 行重置后重走处理（停用事件重放即时生效）', async () => {
    const { inbox, prisma, rows } = buildInbox();
    // 预置一条死信行
    rows.push({
      id: 'ev_dead1',
      eventId: 'evt_deact_dead',
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED],
      status: 'DEAD_LETTER',
      processError: 'x',
      occurredAt: new Date('2026-12-08T02:00:00.000Z'),
    });
    prisma.itemcodeEvent.findUnique = vi.fn(
      async ({ where }: any) => rows.find((r) => r.eventId === where.eventId) ?? null,
    );
    const out = await inbox.replay('evt_deact_dead');
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(rows.find((r) => r.id === 'ev_dead1')?.status).toBe('PROCESSED');
  });

  it('重放仅限 DEAD_LETTER/FAILED：PROCESSED 行返回 duplicate 不重跑', async () => {
    const { inbox, prisma, rows } = buildInbox();
    rows.push({
      id: 'ev_done1',
      eventId: 'evt_done',
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload: {},
      status: 'PROCESSED',
      processError: null,
      occurredAt: new Date(),
    });
    prisma.itemcodeEvent.findUnique = vi.fn(
      async ({ where }: any) => rows.find((r) => r.eventId === where.eventId) ?? null,
    );
    const out = await inbox.replay('evt_done');
    expect(out.status).toBe('duplicate');
  });
});
