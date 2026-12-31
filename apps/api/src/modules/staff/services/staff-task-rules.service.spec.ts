import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import {
  STAFF_TASK_RULE_DEFS,
  OUTBOX_EVENT_TYPES,
  ITEMCODE_EVENT_PAYLOAD_EXAMPLES,
} from '@meiliclub/shared';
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
  // M3-R：CLOSE 规则（taskType NULL）走 findFirst，非 CLOSE 走复合 findUnique
  const staffTaskRule = {
    findUnique: vi.fn(async (_args?: unknown) => null),
    findFirst: vi.fn(async (_args?: unknown) => null),
  };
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

function example(type: keyof typeof ITEMCODE_EVENT_PAYLOAD_EXAMPLES) {
  return ITEMCODE_EVENT_PAYLOAD_EXAMPLES[type] as Record<string, unknown>;
}

function input(over: Partial<RuleEventInput> = {}): RuleEventInput {
  return {
    type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
    sourceType: 'ITEMCODE_EVENT',
    sourceId: 'evt_inbox_1',
    // M3-P0：夹具换真——mono 真实载荷形状（transfer.dispatched）
    payload: example(OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED),
    occurredAt: new Date('2026-12-07T02:00:00.000Z'),
    ...over,
  };
}

describe('StaffTaskRulesService（登记式规则引擎 / 同一事件不重复建任务）', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('白名单 = 代码定义：本地四条 + 入站事件（除收件箱直处理两条），(eventType,taskType) 复合唯一', () => {
    const pairs = STAFF_TASK_RULE_DEFS.map((d) => `${d.eventType}/${d.taskType ?? ''}`);
    // M3-R：同事件多规则靠 taskType 区分（领分 → 售后回访 + 复购提醒）
    expect(new Set(pairs).size).toBe(pairs.length);
    const eventTypes = STAFF_TASK_RULE_DEFS.map((d) => d.eventType as string);
    expect(eventTypes).toContain('coupon.store_visit_claimed');
    expect(eventTypes).toContain('order.store_visit_fulfilled');
    // 收件箱直处理、不建规则：staff.deactivated（停用）/ staff.points_changed（D5-A 员工积分入账）
    // / org.projection（P1 组织人员主数据投影）
    const DIRECT_PROCESSED = ['staff.deactivated', 'staff.points_changed', 'org.projection'];
    for (const k of Object.values(OUTBOX_EVENT_TYPES)) {
      if (DIRECT_PROCESSED.includes(k)) continue;
      expect(eventTypes).toContain(k);
    }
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
      subjectRef: '101', // M3-P0：关单键收敛到 transferId
      dealerExternalId: 88,
    });
    expect(created[0].dealerPath).toEqual([88]);
    expect(created[0].title).toContain('TR20261208001'); // 单号进标题展示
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
    expect(created[0].title).toContain('TR20261208001');
  });

  it('停用→重新启用（M4-A 配置页主链路）→ 事件重新生成任务', async () => {
    const { service, staffTaskRule, copilotTask } = setup();
    staffTaskRule.findUnique.mockResolvedValue({
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      enabled: false,
      delayMinutes: 0,
      titleTemplate: 'x',
      assignTo: 'STORE',
    });
    expect((await service.process(input())).action).toBe('SKIPPED');
    // 运营在后台重新打开开关（行值 enabled=true）→ 不改代码即时恢复
    staffTaskRule.findUnique.mockResolvedValue({
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      enabled: true,
      delayMinutes: 0,
      titleTemplate: 'x',
      assignTo: 'STORE',
    });
    expect((await service.process(input())).action).toBe('CREATE');
    expect(copilotTask.create).toHaveBeenCalledTimes(1);
  });

  it('登记表覆盖派给谁（assignTo=HQ）→ 范围标记按行值落库（总部不落经销商标记）', async () => {
    const { service, staffTaskRule, created } = setup();
    staffTaskRule.findUnique.mockResolvedValue({
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      enabled: true,
      delayMinutes: 0,
      titleTemplate: 'x',
      assignTo: 'HQ',
    });
    await service.process(input());
    expect(created[0].dealerExternalId).toBeNull();
    // HQ 不落经销商链：写库侧是 Prisma JsonNull 哨兵（库里即 NULL）
    expect([null, Prisma.JsonNull]).toContain(created[0].dealerPath);
    expect(created[0].storeId).toBeNull();
  });

  it('即将自动收货 → 升级同单已有待收货任务（taskType 换 RECEIVE_AUTO_SOON）', async () => {
    const { service, copilotTask, created } = setup();
    copilotTask.findFirst.mockResolvedValueOnce({ id: 'task_pending_1', priority: 20 });
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM,
        sourceId: 'evt_near_1',
        payload: example(OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM),
      }),
    );
    expect(out.action).toBe('CREATE');
    expect(out.reason).toContain('升级');
    expect(copilotTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'task_pending_1' },
        data: expect.objectContaining({ taskType: 'RECEIVE_AUTO_SOON', priority: 30 }),
      }),
    );
    expect(created).toHaveLength(0);
  });

  it('收货异常上报 → 异常单待处理（无异常单号，标题/关单键挂流转单）', async () => {
    const { service, created } = setup();
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED,
        sourceId: 'evt_exc_1',
        payload: example(OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED),
      }),
    );
    expect(out.action).toBe('CREATE');
    expect(created[0]).toMatchObject({
      taskType: 'RECEIPT_ABNORMAL',
      subjectType: 'RECEIPT',
      subjectRef: '104', // 异常族与流转单族共用 transferId
      dealerExternalId: 88,
    });
    expect(created[0].title).toBe('流转单 TR20261208004 收货异常待处理');
  });

  it('签收/撤销事实 → 关闭该单未完成任务（CLOSE 按 transferId 匹配）', async () => {
    const { service, copilotTask, created } = setup();
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
        payload: example(OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED),
      }),
    );
    expect(out.action).toBe('CLOSE');
    expect(copilotTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          subjectRef: '101',
          taskType: { in: ['RECEIVE_PENDING', 'RECEIVE_AUTO_SOON'] },
          status: 'PENDING',
        }),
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

  it('异常处理完成（resolvedAll=true）→ 关闭该单异常单任务', async () => {
    const { service, copilotTask } = setup();
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
        sourceId: 'evt_exc_2',
        payload: example(OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED),
      }),
    );
    expect(out.action).toBe('CLOSE');
    expect(copilotTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          subjectRef: '104',
          taskType: { in: ['RECEIPT_ABNORMAL'] },
          status: 'PENDING',
        }),
        data: expect.objectContaining({ status: 'CLOSED' }),
      }),
    );
  });

  it('异常部分解决（resolvedAll=false）→ SKIPPED，保持异常单任务', async () => {
    const { service, copilotTask } = setup();
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
        sourceId: 'evt_exc_3',
        payload: { ...example(OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED), resolvedAll: false },
      }),
    );
    expect(out.action).toBe('SKIPPED');
    expect(out.reason).toContain('resolvedAll');
    expect(copilotTask.updateMany).not.toHaveBeenCalled();
  });

  it('未知事件类型 → UNKNOWN（收件箱负责进死信，不崩溃）', async () => {
    const { service, copilotTask } = setup();
    const out = await service.process(input({ type: 'not.registered.event' }));
    expect(out.action).toBe('UNKNOWN');
    expect(copilotTask.create).not.toHaveBeenCalled();
  });

  it('质量问题退货 → 退货回访 + 退回上级（真实载荷形状，qualityIssue boolean）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
        sourceId: 'evt_ret_1',
        payload: example(OUTBOX_EVENT_TYPES.RETURN_REGISTERED),
      }),
    );
    expect(created.map((c) => c.taskType)).toEqual(['RETURN_VISIT', 'RETURN_ESCALATION']);
    expect(created[0].subjectRef).toBe('55');
    expect(created[1].subjectRef).toBe('55:ESCALATION');
    expect(created[1].payload.assignTo).toBe('HQ');
  });

  it('非质量问题退货 → 只建退货回访', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
        sourceId: 'evt_ret_2',
        payload: { ...example(OUTBOX_EVENT_TYPES.RETURN_REGISTERED), qualityIssue: false },
      }),
    );
    expect(created.map((c) => c.taskType)).toEqual(['RETURN_VISIT']);
  });

  it('窜货预警 → 改 STOCK_MIXED_CHECK 且派总部（HQ 不落范围标记）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
        sourceId: 'evt_warn_1',
        payload: {
          ...example(OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED),
          warningKind: 'MIXED_SELL',
          warningType: 'CROSS_AREA',
          dealerExternalId: 1,
          dealerPath: [1],
        },
      }),
    );
    expect(created[0].taskType).toBe('STOCK_MIXED_CHECK');
    expect(created[0].dealerExternalId).toBeNull();
    expect(created[0].subjectRef).toBe('1:罗丽芬焕颜精华液 30ml');
  });

  it('普通库存预警 → STOCK_WARNING 派经销商（低库存映射 LOW）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
        sourceId: 'evt_warn_2',
        payload: example(OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED),
      }),
    );
    expect(created[0].taskType).toBe('STOCK_WARNING');
    expect(created[0].dealerExternalId).toBe(25);
    expect(created[0].title).toContain('库存预警（LOW）');
  });

  it('库存预警去重：同一经销商同一产品已有 PENDING 任务 → SKIPPED', async () => {
    const { service, copilotTask } = setup();
    copilotTask.findFirst.mockResolvedValueOnce({ id: 'task_warn_existing' });
    const out = await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
        sourceId: 'evt_warn_3',
        payload: example(OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED),
      }),
    );
    expect(out.action).toBe('SKIPPED');
    expect(out.reason).toContain('同一经销商');
  });

  it('缺 productName 的预警按 warningId 去重（窜货每码一任务，不跨产品互相吞）', async () => {
    const { service, created } = setup();
    await service.process(
      input({
        type: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
        sourceId: 'evt_warn_4',
        payload: {
          ...example(OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED),
          warningId: '2001',
          productName: undefined,
        },
      }),
    );
    expect(created[0].subjectRef).toBe('25:2001');
  });

  it('onLocalEvent 只订阅本地两条，货事件镜像广播不重复建任务', async () => {
    const { service } = setup();
    const mirrorEvent = {
      id: 'evt_mirror_1',
      type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      payload: example(OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED),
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

  it('顾客无真名且 username 为 wx_ 占位 → 标题回落「顾客」，不露微信原始 id', async () => {
    const { service, created } = setup();
    (service as any).prisma.user.findUnique = vi.fn(async () => ({
      nickname: null,
      username: 'wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM',
      contacts: [],
    }));
    await service.process(
      input({
        type: 'coupon.store_visit_claimed',
        sourceType: 'MALL_EVENT',
        sourceId: 'evt_wx_1',
        userId: 'user_wx_1',
        payload: { storeId: 'store_1', customerName: 'wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM' },
      }),
    );
    expect(created).toHaveLength(1);
    expect(created[0].title).toBe('顾客 领取了到店券，请准备接待（滨江店）');
    expect(created[0].title).not.toContain('wx_');
    expect(created[0].payload.customerName).toBeUndefined();
  });

  it('顾客有昵称 / 企微昵称 → 标题展示真名（不被 wx_ 占位 username 覆盖）', async () => {
    const { service, created } = setup();
    (service as any).prisma.user.findUnique = vi.fn(async () => ({
      nickname: null,
      username: 'wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM',
      contacts: [{ nickname: '王女士' }],
    }));
    await service.process(
      input({
        type: 'coupon.store_visit_claimed',
        sourceType: 'MALL_EVENT',
        sourceId: 'evt_wx_2',
        userId: 'user_wx_2',
        payload: { storeId: 'store_1', customerName: 'wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM' },
      }),
    );
    expect(created[0].title).toBe('王女士 领取了到店券，请准备接待（滨江店）');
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
        sourceId: 'evt_ret_3',
        payload: { ...example(OUTBOX_EVENT_TYPES.RETURN_REGISTERED), userId: 'user_2' },
      }),
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'itemcode', userId: 'user_2' }),
    );
  });
});
