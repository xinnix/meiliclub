import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STAFF_TASK_RULE_DEFS, OUTBOX_EVENT_TYPES } from '@meiliclub/shared';
import { StaffTaskRulesService } from './staff-task-rules.service';
import type { RuleEventInput } from './staff-task-rules.service';

/** 构造 mock Prisma + EventService（联调不依赖真实 DB） */
function setup() {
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
  const staffTaskRule = { findUnique: vi.fn(async () => null) };
  const store = {
    findUnique: vi.fn(async () => ({
      id: 'store_1',
      name: '滨江店',
      externalId: 305,
      dealer: { externalId: 305 },
    })),
  };
  const storeStaff = { findUnique: vi.fn(async () => ({ externalId: 77 })) };
  const user = { findUnique: vi.fn(async () => ({ nickname: '王女士' })) };
  const prisma: any = { copilotTask, staffTaskRule, store, storeStaff, user };
  const eventService: any = { emit: vi.fn(async () => ({ id: 'evt_1' })) };
  const service = new StaffTaskRulesService(prisma, eventService);
  return { service, copilotTask, staffTaskRule, eventService, created };
}

function input(over: Partial<RuleEventInput> = {}): RuleEventInput {
  return {
    type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
    sourceType: 'ITEMCODE_EVENT',
    sourceId: 'evt_inbox_1',
    payload: { transferNo: 'TR20261207001', dealerExternalId: 305 },
    occurredAt: new Date('2026-12-07T02:00:00.000Z'),
    ...over,
  };
}

describe('StaffTaskRulesService（登记式规则引擎 / 同一事件不重复建任务）', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('白名单 = 代码定义：覆盖本地两条 + 八条货事件，且每条事件类型唯一', () => {
    const keys = STAFF_TASK_RULE_DEFS.map((d) => d.eventType);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('coupon.store_visit_claimed');
    expect(keys).toContain('order.store_visit_fulfilled');
    for (const k of Object.values(OUTBOX_EVENT_TYPES)) expect(keys).toContain(k);
  });

  it('货事件 → 建任务：幂等键 sourceType+sourceId+taskType 正确落在 create.data', async () => {
    const { service, copilotTask, created } = setup();
    const out = await service.process(input());
    expect(out.action).toBe('CREATE');
    expect(copilotTask.create).toHaveBeenCalledTimes(1);
    expect(created[0]).toMatchObject({
      surface: 'STAFFAPP',
      sourceType: 'ITEMCODE_EVENT',
      sourceId: 'evt_inbox_1',
      taskType: 'RECEIVE_PENDING',
      subjectType: 'TRANSFER',
      subjectRef: 'TR20261207001',
      dealerExternalId: 305,
    });
  });

  it('同一事件重复处理：P2002 → 幂等跳过，不重复建任务', async () => {
    const { service, copilotTask, created } = setup();
    await service.process(input());
    // 第二次：模拟数据库三元唯一冲突
    const { Prisma } = await import('@meiliclub/database');
    const err = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '7.2.0',
    });
    copilotTask.create.mockRejectedValueOnce(err);
    copilotTask.findFirst.mockResolvedValueOnce({ id: 'task_existing' });

    const out = await service.process(input());
    expect(out.action).toBe('SKIPPED');
    expect(out.reason).toContain('同一事件');
    expect(created).toHaveLength(1);
  });

  it('规则停用（登记表 enabled=false）→ SKIPPED，不建任务', async () => {
    const { service, staffTaskRule, copilotTask } = setup();
    staffTaskRule.findUnique.mockResolvedValue({
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      enabled: false,
      delayMinutes: 0,
      titleTemplate: 'x',
      assignTo: 'STORE',
    });
    const out = await service.process(input());
    expect(out.action).toBe('SKIPPED');
    expect(copilotTask.create).not.toHaveBeenCalled();
  });

  it('登记表覆盖延迟分钟 → triggerAt = occurredAt + delayMinutes', async () => {
    const { service, staffTaskRule, created } = setup();
    staffTaskRule.findUnique.mockResolvedValue({
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      enabled: true,
      delayMinutes: 180,
      titleTemplate: '自定义 {{transferNo}}',
      assignTo: 'STORE',
    });
    await service.process(input());
    expect(new Date(created[0].triggerAt).getTime() - input().occurredAt.getTime()).toBe(
      180 * 60_000,
    );
    expect(created[0].title).toContain('TR20261207001');
  });

  it('顾客本地事件：领到店券 → 接待准备（无延迟，美容师优先 → 门店范围）', async () => {
    const { service, created } = setup();
    const out = await service.process(
      input({
        type: 'coupon.store_visit_claimed',
        sourceType: 'MALL_EVENT',
        sourceId: 'evt_mall_1',
        userId: 'user_1',
        payload: { storeId: 'store_1', storeStaffId: 'ss_1' },
      }),
    );
    expect(out.action).toBe('CREATE');
    expect(created[0]).toMatchObject({
      taskType: 'RECEPTION_PREP',
      sourceType: 'MALL_EVENT',
      sourceId: 'evt_mall_1',
      beauticianExternalId: 77,
      dealerExternalId: 305,
      storeId: 'store_1',
      userId: 'user_1',
    });
    expect(new Date(created[0].triggerAt).getTime()).toBe(input().occurredAt.getTime());
  });

  it('顾客本地事件：核销 → 售后回访（延迟 2 天）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: 'order.store_visit_fulfilled',
        sourceType: 'MALL_EVENT',
        sourceId: 'evt_mall_2',
        userId: 'user_1',
        payload: { storeId: 'store_1' },
      }),
    );
    expect(created[0].taskType).toBe('AFTERSALE_VISIT');
    expect(new Date(created[0].triggerAt).getTime() - input().occurredAt.getTime()).toBe(
      2 * 24 * 60 * 60_000,
    );
  });

  it('onLocalEvent 只订阅本地两条，货事件镜像广播不重复建任务', async () => {
    const { service } = setup();
    const mirrorEvent = {
      id: 'evt_mirror_1',
      type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      payload: { transferNo: 'TR001' },
      occurredAt: new Date('2026-12-07T02:00:00.000Z'),
    };
    await service.onLocalEvent(mirrorEvent);
    expect((service as any).prisma.copilotTask.create).not.toHaveBeenCalled();
  });

  it('onLocalEvent 收到本地顾客事件 → 立即建任务', async () => {
    const { service } = setup();
    await service.onLocalEvent({
      id: 'evt_local_1',
      type: 'coupon.store_visit_claimed',
      payload: { storeId: 'store_1' },
      userId: 'user_1',
      occurredAt: new Date('2026-12-07T02:00:00.000Z'),
    });
    expect((service as any).prisma.copilotTask.create).toHaveBeenCalledTimes(1);
  });

  it('本地事件顾客身份 → 已由 emit 写入 events 表，不重复写顾客事件流', async () => {
    const { service, eventService } = setup();
    await service.process(
      input({
        type: 'order.store_visit_fulfilled',
        sourceType: 'MALL_EVENT',
        sourceId: 'evt_mall_3',
        userId: 'user_1',
        payload: { storeId: 'store_1' },
      }),
    );
    expect(eventService.emit).toHaveBeenCalledTimes(0); // 本地事件已在 events 表，不重复写

    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
        payload: { returnNo: 'RT1', userId: 'user_2' },
      }),
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'itemcode', userId: 'user_2' }),
    );
  });

  it('签收/撤销事实 → 关闭该单未完成任务（CLOSE）', async () => {
    const { service, copilotTask, created } = setup();
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
        payload: { transferNo: 'TR20261207001' },
      }),
    );
    expect(out.action).toBe('CLOSE');
    expect(copilotTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ subjectRef: 'TR20261207001', status: 'PENDING' }),
        data: expect.objectContaining({ status: 'CLOSED' }),
      }),
    );
    expect(created).toHaveLength(0);
  });

  it('缺关单键 → SKIPPED，不误关全表', async () => {
    const { service, copilotTask } = setup();
    const out = await service.process(
      input({ type: OUTBOX_EVENT_TYPES.TRANSFER_REVOKED, payload: {} }),
    );
    expect(out.action).toBe('SKIPPED');
    expect(copilotTask.updateMany).not.toHaveBeenCalled();
  });

  it('未知事件类型 → UNKNOWN（收件箱负责进死信，不崩溃）', async () => {
    const { service, copilotTask } = setup();
    const out = await service.process(input({ type: 'not.registered.event' }));
    expect(out.action).toBe('UNKNOWN');
    expect(copilotTask.create).not.toHaveBeenCalled();
  });

  it('itemcode.* 任务书别名 → 归一化后命中规范键规则', async () => {
    const { service, created } = setup();
    const out = await service.process(input({ type: 'itemcode.transfer.dispatched' }));
    expect(out.action).toBe('CREATE');
    expect(created[0].taskType).toBe('RECEIVE_PENDING');
  });

  it('质量问题退货 → 另加一条退回上级（不同 taskType 各自幂等）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
        payload: { returnNo: 'RT2', qualityIssue: true },
      }),
    );
    expect(created.map((c) => c.taskType)).toEqual(['RETURN_VISIT', 'RETURN_ESCALATION']);
  });

  it('窜货预警 → 改 STOCK_MIXED_CHECK 且派总部（HQ 不落范围标记）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: 'itemcode.stock.warning',
        payload: { productName: '精华', warningKind: 'MIXED_SELL', dealerExternalId: 305 },
      }),
    );
    expect(created[0].taskType).toBe('STOCK_MIXED_CHECK');
    expect(created[0].dealerExternalId).toBeNull();
  });
});
