import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import {
  OUTBOX_EVENT_TYPES,
  ItemcodeInboundEventSchema,
  ITEMCODE_EVENT_PAYLOAD_EXAMPLES,
  normalizeItemcodePayload,
} from '@meiliclub/shared';
import { ItemcodeEventInboxService } from './itemcode-event-inbox.service';

function event(over: Record<string, unknown> = {}) {
  return ItemcodeInboundEventSchema.parse({
    eventId: 'evt_d3_001',
    type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
    // M3-P0：夹具换真——mono 真实载荷形状（假载荷测不出契约漂移）
    payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED],
    ...over,
  });
}

const CRED = { WX_WORK_CORP_ID: 'corp', WX_WORK_SECRET: 'sec' };

function setup(settingsValues: Record<string, string> = CRED) {
  const rows: any[] = [];
  const itemcodeEvent = {
    findUnique: vi.fn(
      async ({ where }: any) => rows.find((r) => r.eventId === where.eventId) ?? null,
    ),
    create: vi.fn(async ({ data }: any) => {
      const row = { id: `row_${rows.length + 1}`, ...data };
      rows.push(row);
      return row;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const row = rows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    }),
  };
  const rules: any = { process: vi.fn(async () => ({ action: 'CREATE', matched: true })) };
  const session: any = { deactivateByStaffExtId: vi.fn(async () => true) };
  const points: any = { creditFromEvent: vi.fn(async () => ({ status: 'credited' })) };
  const storeStaff = { updateMany: vi.fn(async () => ({ count: 1 })) };
  const employee = {
    findMany: vi.fn(async () => [] as Array<{ wecomUserid: string }>),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const liveCode = {
    findMany: vi.fn(
      async (_args?: unknown) =>
        [] as Array<{ id: string; state: string; contactWayConfigId: string }>,
    ),
    update: vi.fn(async () => ({})),
  };
  const settings: any = { get: vi.fn((key: string) => settingsValues[key]) };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'TK'),
    delContactWay: vi.fn(async () => ({ errcode: 0 })),
  };
  const orgProjection = {
    applyProjection: vi.fn(async (..._args: any[]) => ({
      revision: '20261231-001',
      full: false,
      employees: { created: 0, updated: 0, deactivated: 0 },
      storeStaff: { updated: 0, deactivated: 0, paired: 0, notFound: 0 },
      conflicts: [],
    })),
  };
  const prisma: any = { itemcodeEvent, storeStaff, employee, liveCode };
  return {
    service: new ItemcodeEventInboxService(
      prisma,
      rules,
      session,
      points,
      orgProjection as any,
      settings,
      wecomApi,
    ),
    itemcodeEvent,
    storeStaff,
    employee,
    liveCode,
    settings,
    wecomApi,
    rules,
    session,
    points,
    orgProjection,
    rows,
  };
}

describe('ItemcodeEventInboxService（收件箱幂等 / 死信不崩溃）', () => {
  it('首次事件 → 落 RECEIVED → 跑规则 → PROCESSED', async () => {
    const { service, rules, rows } = setup();
    const out = await service.receive(event());
    expect(out.status).toBe('processed');
    expect(rules.process).toHaveBeenCalledTimes(1);
    expect(rows[0]).toMatchObject({ eventId: 'evt_d3_001', status: 'PROCESSED' });
    expect(rows[0].processedAt).toBeInstanceOf(Date);
  });

  it('重复事件（同一 eventId）→ duplicate，不重复跑规则（幂等边界）', async () => {
    const { service, rules, itemcodeEvent } = setup();
    await service.receive(event());
    const out = await service.receive(event());
    expect(out.status).toBe('duplicate');
    expect(rules.process).toHaveBeenCalledTimes(1);
    expect(itemcodeEvent.create).toHaveBeenCalledTimes(1);
  });

  it('并发重复投递（create P2002）→ duplicate，不抛异常', async () => {
    const { service, itemcodeEvent, rules } = setup();
    itemcodeEvent.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '7.2.0' }),
    );
    const out = await service.receive(event());
    expect(out.status).toBe('duplicate');
    expect(rules.process).not.toHaveBeenCalled();
  });

  it('未知事件类型 → DEAD_LETTER 终态 + 不跑规则（不崩溃）', async () => {
    const { service, rules, rows } = setup();
    const out = await service.receive(event({ type: 'not.registered.event' }));
    expect(out.status).toBe('dead_letter');
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('DEAD_LETTER');
    expect(rows[0].processError).toContain('未登记');
  });

  it('载荷不合法（缺 eventId）→ zod 在入口拒绝，不进收件箱', () => {
    const parsed = ItemcodeInboundEventSchema.safeParse({ type: 'transfer.dispatched' });
    expect(parsed.success).toBe(false);
  });

  it('occurredAt 非法 → DEAD_LETTER，不抛', async () => {
    const { service, rules } = setup();
    const out = await service.receive(event({ occurredAt: 'not-a-date' }));
    expect(out.status).toBe('dead_letter');
    expect(rules.process).not.toHaveBeenCalled();
  });

  it('规则处理抛错 → FAILED + 抛出（触发中台退避重发），不吞错', async () => {
    const { service, rules, rows } = setup();
    rules.process.mockRejectedValueOnce(new Error('db down'));
    await expect(service.receive(event())).rejects.toThrow('db down');
    expect(rows[0].status).toBe('FAILED');
    expect(rows[0].processError).toBe('db down');
  });

  it('M3-P0：mono 数值 id 载荷可解析，落库与消费前归一化成 string（防类型漂移死信）', async () => {
    const { service, rules, rows } = setup();
    const legacy = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED],
      transferId: 101, // mono BaseEntity 数值 id 历史形状
    };
    const out = await service.receive(event({ payload: legacy }) as never);
    expect(out.status).toBe('processed');
    const stored = rows[0].payload as Record<string, unknown>;
    expect(stored.transferId).toBe('101');
    expect(rules.process.mock.calls[0][0].payload.transferId).toBe('101');
    expect(normalizeItemcodePayload({ transferId: 7 })).toEqual({ transferId: '7' });
  });

  it('M3-P0：warningKind 未映射值 → 死信且 processError 写明实收值', async () => {
    const { service, rules, rows } = setup();
    const bad = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED],
      warningKind: 'SLOW_MOVING',
    };
    const out = await service.receive(
      event({ type: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED, payload: bad }) as never,
    );
    expect(out.status).toBe('dead_letter');
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('DEAD_LETTER');
    expect(rows[0].processError).toContain('SLOW_MOVING');
  });
});

describe('ItemcodeEventInboxService（D5-A staff.points_changed 直处理）', () => {
  it('入账事件 → creditFromEvent → PROCESSED + POINTS_CREDITED，不进规则引擎', async () => {
    const { service, rules, points, rows } = setup();
    const payload = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED];
    const out = await service.receive(
      event({ type: OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED, payload }) as never,
    );
    expect(out.status).toBe('processed');
    expect(out).toMatchObject({ outcome: 'POINTS_CREDITED' });
    expect(points.creditFromEvent).toHaveBeenCalledTimes(1);
    expect(points.creditFromEvent.mock.calls[0][0]).toMatchObject({
      identityType: 'expert',
      identityExtId: 301,
      credentialId: '555',
    });
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({ status: 'PROCESSED' });
  });

  it('凭证已见（重投）→ PROCESSED + POINTS_SKIPPED（幂等跳过审计可见）', async () => {
    const { service, points } = setup();
    points.creditFromEvent.mockResolvedValue({ status: 'skipped', reason: 'CREDENTIAL_SEEN' });
    const out = await service.receive(
      event({
        type: OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED,
        payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
      }) as never,
    );
    expect(out.status).toBe('processed');
    expect(out).toMatchObject({ outcome: 'POINTS_SKIPPED:CREDENTIAL_SEEN' });
  });

  it('负数扣回（RETURN 形状）照常进 creditFromEvent（不拒负）', async () => {
    const { service, points } = setup();
    const payload = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
      credentialId: '8823',
      amount: -20,
      sourceType: 'RETURN',
      sourceId: '55',
    };
    const out = await service.receive(
      event({ type: OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED, payload }) as never,
    );
    expect(out.status).toBe('processed');
    expect(points.creditFromEvent.mock.calls[0][0].amount).toBe(-20);
    expect(points.creditFromEvent.mock.calls[0][0].sourceType).toBe('RETURN');
  });

  it('载荷不合规（缺 credentialId）→ 死信终态，不入账', async () => {
    const { service, points, rows } = setup();
    const bad = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
    };
    delete (bad as Record<string, unknown>).credentialId;
    const out = await service.receive(
      event({ type: OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED, payload: bad }) as never,
    );
    expect(out.status).toBe('dead_letter');
    expect(points.creditFromEvent).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('DEAD_LETTER');
    expect(rows[0].processError).toContain('credentialId');
  });

  it('入账抛错 → FAILED + 抛出（中台退避重发；入账幂等可重入）', async () => {
    const { service, points, rows } = setup();
    points.creditFromEvent.mockRejectedValue(new Error('db down'));
    await expect(
      service.receive(
        event({
          type: OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED,
          payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
        }) as never,
      ),
    ).rejects.toThrow('db down');
    expect(rows[0]).toMatchObject({ status: 'FAILED' });
    expect(rows[0].processError).toContain('db down');
  });
});

describe('ItemcodeEventInboxService（P1 org.projection 直处理）', () => {
  it('合法投影事件 → orgProjection.applyProjection → PROCESSED，不进规则引擎', async () => {
    const { service, rules, points, orgProjection, rows } = setup();
    const payload = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.ORG_PROJECTION];
    const out = await service.receive(
      event({ eventId: 'evt_org_1', type: OUTBOX_EVENT_TYPES.ORG_PROJECTION, payload }) as never,
    );
    expect(out).toMatchObject({ status: 'processed', outcome: 'ORG_PROJECTION_APPLIED' });
    expect(orgProjection.applyProjection).toHaveBeenCalledTimes(1);
    expect(orgProjection.applyProjection.mock.calls[0][0]).toMatchObject({
      revision: '20261231-001',
      full: false,
    });
    expect(rules.process).not.toHaveBeenCalled();
    expect(points.creditFromEvent).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({ status: 'PROCESSED' });
  });

  it('旧 revision 跳过 → PROCESSED + ORG_PROJECTION_SKIPPED', async () => {
    const { service, orgProjection } = setup();
    orgProjection.applyProjection.mockResolvedValueOnce({
      revision: '20261231-001',
      skipped: 'STALE_REVISION',
      full: false,
      employees: { created: 0, updated: 0, deactivated: 0 },
      storeStaff: { updated: 0, deactivated: 0, paired: 0, notFound: 0 },
      conflicts: [],
    } as any);
    const out = await service.receive(
      event({
        eventId: 'evt_org_2',
        type: OUTBOX_EVENT_TYPES.ORG_PROJECTION,
        payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.ORG_PROJECTION],
      }) as never,
    );
    expect(out).toMatchObject({
      status: 'processed',
      outcome: 'ORG_PROJECTION_SKIPPED:STALE_REVISION',
    });
  });

  it('载荷不符合契约（缺 revision）→ 死信终态，不调用服务', async () => {
    const { service, orgProjection, rows } = setup();
    const out = await service.receive(
      event({
        eventId: 'evt_org_bad',
        type: OUTBOX_EVENT_TYPES.ORG_PROJECTION,
        payload: { generatedAt: '2026-12-31T00:00:00Z', full: false, members: [] },
      }) as never,
    );
    expect(out.status).toBe('dead_letter');
    expect(orgProjection.applyProjection).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({ status: 'DEAD_LETTER' });
    expect(rows[0].processError).toContain('载荷不符合契约');
  });

  it('处理抛错 → FAILED + 抛出（触发退避重发）', async () => {
    const { service, orgProjection, rows } = setup();
    orgProjection.applyProjection.mockRejectedValueOnce(new Error('db down'));
    await expect(
      service.receive(
        event({
          eventId: 'evt_org_fail',
          type: OUTBOX_EVENT_TYPES.ORG_PROJECTION,
          payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.ORG_PROJECTION],
        }) as never,
      ),
    ).rejects.toThrow('db down');
    expect(rows[0]).toMatchObject({ status: 'FAILED' });
  });
});

describe('ItemcodeEventInboxService（staff.deactivated 扩展键自动停用）', () => {
  const deactivationEvent = (payload: Record<string, unknown>, eventId = 'evt_deact_ext') =>
    event({
      eventId,
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload,
    }) as never;

  const extendedPayload = {
    brandId: 1,
    staffExtId: 301,
    phone: '13700000001',
    personExtId: 501,
    expertExtIds: [301, 302],
    wecomUserids: ['wx_emp_301'],
  };

  it('带新字段事件：同时停用 StaffAccount / StoreStaff / Employee（by-extId + wecomUserid）', async () => {
    const { service, session, storeStaff, employee, rules, rows } = setup();
    const out = await service.receive(deactivationEvent(extendedPayload));

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(session.deactivateByStaffExtId).toHaveBeenCalledWith(301);
    expect(storeStaff.updateMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        OR: [{ externalId: { in: [301, 302] } }, { personExtId: 501 }],
      },
      data: { isActive: false },
    });
    expect(employee.updateMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        OR: [{ wecomUserid: { in: ['wx_emp_301'] } }, { personExtId: 501 }],
      },
      data: { isActive: false },
    });
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('仅 personExtId 路径：按 personExtId 停用 StoreStaff 与 Employee', async () => {
    const { service, storeStaff, employee } = setup();
    const out = await service.receive(
      deactivationEvent(
        { brandId: 1, staffExtId: 301, phone: 'x', personExtId: 501 },
        'evt_by_person',
      ),
    );
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(storeStaff.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ personExtId: 501 }] },
      data: { isActive: false },
    });
    expect(employee.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ personExtId: 501 }] },
      data: { isActive: false },
    });
  });

  it('仅 expertExtIds / wecomUserids 路径：分别按 externalId 与 wecomUserid 停用', async () => {
    const { service, storeStaff, employee } = setup();
    await service.receive(
      deactivationEvent(
        { brandId: 1, staffExtId: 301, phone: 'x', expertExtIds: ['401'], wecomUserids: ['wx_a'] },
        'evt_by_lists',
      ),
    );
    expect(storeStaff.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ externalId: { in: [401] } }] },
      data: { isActive: false },
    });
    expect(employee.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ wecomUserid: { in: ['wx_a'] } }] },
      data: { isActive: false },
    });
  });

  it('旧格式事件（无扩展键）：仅停用 StaffAccount，不查询/更新 StoreStaff/Employee', async () => {
    const { service, session, storeStaff, employee } = setup();
    const out = await service.receive(
      deactivationEvent({ brandId: 1, staffExtId: 301, phone: '13700000001' }, 'evt_deact_old'),
    );
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(session.deactivateByStaffExtId).toHaveBeenCalledWith(301);
    expect(storeStaff.updateMany).not.toHaveBeenCalled();
    expect(employee.updateMany).not.toHaveBeenCalled();
  });

  it('重复执行处理逻辑（重放）不报错：updateMany 命中 0 仍 PROCESSED', async () => {
    const { service, storeStaff, employee, rows } = setup();
    await service.receive(deactivationEvent(extendedPayload, 'evt_deact_rep'));
    // 模拟二次执行（停用幂等：已全部停用 → 命中 0）
    storeStaff.updateMany.mockResolvedValue({ count: 0 });
    employee.updateMany.mockResolvedValue({ count: 0 });
    rows[0].status = 'DEAD_LETTER';
    const out = await service.replay('evt_deact_rep');
    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(rows[0].status).toBe('PROCESSED');
  });
});

describe('ItemcodeEventInboxService（staff.deactivated 无 staffExtId 新载荷）', () => {
  const deactivationEvent = (payload: Record<string, unknown>, eventId: string) =>
    event({
      eventId,
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload,
    }) as never;

  it('无 staffExtId + personExtId：停用 StoreStaff/Employee，不触碰 StaffAccount，PROCESSED', async () => {
    const { service, session, storeStaff, employee, rules, rows } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'wx_emp_501' }]);
    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: '13700000001', personExtId: 501 }, 'evt_no_staff'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(session.deactivateByStaffExtId).not.toHaveBeenCalled();
    expect(storeStaff.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ personExtId: 501 }] },
      data: { isActive: false },
    });
    expect(employee.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ personExtId: 501 }] },
      data: { isActive: false },
    });
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('无 staffExtId 且仅 expertExtIds / wecomUserids：按列表分别停用 StoreStaff 与 Employee', async () => {
    const { service, session, storeStaff, employee } = setup();
    const out = await service.receive(
      deactivationEvent(
        { brandId: 1, phone: 'x', expertExtIds: [401], wecomUserids: ['wx_a'] },
        'evt_no_staff_lists',
      ),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(session.deactivateByStaffExtId).not.toHaveBeenCalled();
    expect(storeStaff.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ externalId: { in: [401] } }] },
      data: { isActive: false },
    });
    expect(employee.updateMany).toHaveBeenCalledWith({
      where: { isActive: true, OR: [{ wecomUserid: { in: ['wx_a'] } }] },
      data: { isActive: false },
    });
  });

  it('空载荷（无任何身份键）→ DEAD_LETTER，不调用任何停用', async () => {
    const { service, session, storeStaff, employee, rules, rows } = setup();
    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: '13700000001' }, 'evt_empty_payload'),
    );

    expect(out.status).toBe('dead_letter');
    expect(out).toMatchObject({ reason: expect.stringContaining('至少需要') });
    expect(session.deactivateByStaffExtId).not.toHaveBeenCalled();
    expect(storeStaff.updateMany).not.toHaveBeenCalled();
    expect(employee.updateMany).not.toHaveBeenCalled();
    expect(rules.process).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('DEAD_LETTER');
  });

  it('staffExtId 非正整数 / 非法类型 → DEAD_LETTER', async () => {
    const { service, session, rows } = setup();
    const out = await service.receive(
      deactivationEvent(
        { brandId: 1, phone: 'x', staffExtId: 0, personExtId: 501 },
        'evt_bad_staff_id',
      ),
    );
    expect(out.status).toBe('dead_letter');
    expect(session.deactivateByStaffExtId).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('DEAD_LETTER');
  });
});

describe('ItemcodeEventInboxService（停用 Employee 清理企微个人「联系我」活码）', () => {
  const deactivationEvent = (payload: Record<string, unknown>, eventId: string) =>
    event({
      eventId,
      type: OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
      payload,
    }) as never;
  const personalCode = { id: 'lc1', state: 'emp_zhangsan', contactWayConfigId: 'cfg_emp_1' };

  it('停用 Employee 后：查 ACTIVE emp_/ap_ 个人码 → delContactWay → LiveCode 置 DISABLED', async () => {
    const { service, employee, liveCode, wecomApi, rows } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'zhangsan' }]);
    liveCode.findMany.mockResolvedValue([personalCode]);

    const out = await service.receive(
      deactivationEvent(
        { brandId: 1, staffExtId: 301, phone: 'x', wecomUserids: ['zhangsan'] },
        'evt_cleanup_emp',
      ),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(liveCode.findMany).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        memberUserids: { array_contains: ['zhangsan'] },
        OR: [{ state: { startsWith: 'emp_' } }, { state: { startsWith: 'ap_' } }],
      },
      select: { id: true, state: true, contactWayConfigId: true },
    });
    expect(wecomApi.getAccessToken).toHaveBeenCalledWith('corp', 'sec');
    expect(wecomApi.delContactWay).toHaveBeenCalledWith('TK', 'cfg_emp_1');
    expect(liveCode.update).toHaveBeenCalledWith({
      where: { id: 'lc1' },
      data: { status: 'DISABLED' },
    });
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('ap_ 插件码（scene=1 config_id）同样清理', async () => {
    const { service, employee, liveCode, wecomApi } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'lisi' }]);
    liveCode.findMany.mockResolvedValue([
      { id: 'lc2', state: 'ap_abc123def456', contactWayConfigId: 'cfg_ap_2' },
    ]);

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['lisi'] }, 'evt_cleanup_ap'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(wecomApi.delContactWay).toHaveBeenCalledWith('TK', 'cfg_ap_2');
    expect(liveCode.update).toHaveBeenCalledWith({
      where: { id: 'lc2' },
      data: { status: 'DISABLED' },
    });
  });

  it('无 staffExtId 路径（personExtId 命中 Employee）同样触发个人码清理', async () => {
    const { service, session, employee, liveCode, wecomApi } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'wangwu' }]);
    liveCode.findMany.mockResolvedValue([
      { id: 'lc3', state: 'emp_wangwu', contactWayConfigId: 'cfg_emp_3' },
    ]);

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', personExtId: 501 }, 'evt_cleanup_no_staff'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(session.deactivateByStaffExtId).not.toHaveBeenCalled();
    expect(wecomApi.delContactWay).toHaveBeenCalledWith('TK', 'cfg_emp_3');
    expect(liveCode.update).toHaveBeenCalledWith({
      where: { id: 'lc3' },
      data: { status: 'DISABLED' },
    });
  });

  it('未命中 Employee（无 wecomUserid）→ 不查 LiveCode、不调企微', async () => {
    const { service, liveCode, wecomApi } = setup();
    const out = await service.receive(
      deactivationEvent(
        { brandId: 1, staffExtId: 301, phone: 'x', wecomUserids: ['ghost'] },
        'evt_no_emp',
      ),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(liveCode.findMany).not.toHaveBeenCalled();
    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(liveCode.update).not.toHaveBeenCalled();
  });

  it('非个人码（emp_/ap_ 之外的 lc_/kf_）不匹配：查询条件限定前缀 + ACTIVE，不误删', async () => {
    const { service, employee, liveCode, wecomApi } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'zhangsan' }]);
    // 模拟 DB 只返回匹配前缀的码；门店/客服码不在查询结果里
    liveCode.findMany.mockResolvedValue([]);

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['zhangsan'] }, 'evt_non_personal'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    const where = (
      liveCode.findMany.mock.calls[0][0] as { where: { status: string; OR: unknown[] } }
    ).where;
    expect(where.status).toBe('ACTIVE');
    expect(where.OR).toEqual([{ state: { startsWith: 'emp_' } }, { state: { startsWith: 'ap_' } }]);
    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(liveCode.update).not.toHaveBeenCalled();
  });

  it('删除失败只 warn：事件仍 PROCESSED/DEACTIVATED，LiveCode 保留 ACTIVE', async () => {
    const { service, employee, liveCode, wecomApi, rows } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'zhangsan' }]);
    liveCode.findMany.mockResolvedValue([personalCode]);
    wecomApi.delContactWay.mockRejectedValueOnce(new Error('wecom 41044'));

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['zhangsan'] }, 'evt_del_fail'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(liveCode.update).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('企微凭据缺失：不调企微 API、不阻断，仅本地停用匹配个人码', async () => {
    const { service, employee, liveCode, wecomApi, rows } = setup({});
    employee.findMany.mockResolvedValue([{ wecomUserid: 'zhangsan' }]);
    liveCode.findMany.mockResolvedValue([personalCode]);

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['zhangsan'] }, 'evt_no_cred'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(wecomApi.getAccessToken).not.toHaveBeenCalled();
    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(liveCode.update).toHaveBeenCalledWith({
      where: { id: 'lc1' },
      data: { status: 'DISABLED' },
    });
    expect(rows[0].status).toBe('PROCESSED');
  });

  it('mock 形态 config_id：跳过企微 API，仅本地停用', async () => {
    const { service, employee, liveCode, wecomApi } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'demo' }]);
    liveCode.findMany.mockResolvedValue([
      { id: 'lc_mock', state: 'emp_demo', contactWayConfigId: 'mock_cfg_1' },
    ]);

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['demo'] }, 'evt_mock_cfg'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(liveCode.update).toHaveBeenCalledWith({
      where: { id: 'lc_mock' },
      data: { status: 'DISABLED' },
    });
  });

  it('清理过程异常（LiveCode 查询抛错）只 warn，不阻断事件处理', async () => {
    const { service, employee, liveCode, wecomApi, rows } = setup();
    employee.findMany.mockResolvedValue([{ wecomUserid: 'zhangsan' }]);
    liveCode.findMany.mockRejectedValueOnce(new Error('db glitch'));

    const out = await service.receive(
      deactivationEvent({ brandId: 1, phone: 'x', wecomUserids: ['zhangsan'] }, 'evt_cleanup_err'),
    );

    expect(out).toMatchObject({ status: 'processed', outcome: 'DEACTIVATED' });
    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(rows[0].status).toBe('PROCESSED');
  });
});
