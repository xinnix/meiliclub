import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { OUTBOX_EVENT_TYPES, STAFF_TASK_RULE_DEFS } from '@meiliclub/shared';
import { NotFoundBusinessException } from '../../../core/exceptions';
import {
  CreateStaffTaskRuleSchema,
  UpdateStaffTaskRuleSchema,
  assertRuleConfigurable,
  createStaffTaskRule,
  deleteStaffTaskRule,
  rulePageWhere,
  updateStaffTaskRule,
} from './staff-task-rule.router';

/**
 * 员工任务规则登记表路由（登记表可编辑化）：
 * - 可见/可改范围 = STAFF_TASK_RULE_EVENT_TYPES（货规则族 + 顾客回访类全部走规则表的事件）；
 * - 新增/编辑只允许代码 DEF 已注册的 (eventType, taskType) 组合，逻辑字段一律从 DEF 回填；
 * - 逻辑字段（action/closeTaskTypes/subjectType/priority 等）strict 拒绝，不在登记表编辑；
 * - 删除登记行反馈 restoredToDefault（引擎回落代码默认，不改变规则逻辑）；
 * - 权限 403 由 permissionProcedure('stafftaskrule', read|update) 通用中间件强制。
 */

const GOODS_ROW = {
  id: 'rule_goods',
  eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
  taskType: 'RECEIVE_PENDING',
  name: '流转单发出 → 待收货',
  enabled: true,
  delayMinutes: 0,
  titleTemplate: '流转单 {{transferNo}} 已发出，请安排收货',
  assignTo: 'STORE',
};
const CUSTOMER_ROW = {
  id: 'rule_1',
  eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
  taskType: 'NEW_CUSTOMER_VISIT',
  name: '新客回访 → 首次领分 1 天后',
  enabled: true,
  delayMinutes: 1440,
  titleTemplate: '{{customerName}} 首次领取积分，请做新客回访',
  assignTo: 'STORE',
};

function prismaWith(opts: { row?: Record<string, unknown> | null; duplicate?: unknown } = {}) {
  const row = opts.row === undefined ? CUSTOMER_ROW : opts.row;
  const update = vi.fn(async ({ data }: any) => ({ ...(row ?? {}), ...data }));
  const create = vi.fn(async ({ data }: any) => ({ id: 'rule_new', ...data }));
  const remove = vi.fn(async () => row);
  const prisma: any = {
    staffTaskRule: {
      findUnique: vi.fn(async () => row),
      findFirst: vi.fn(async () => opts.duplicate ?? null),
      update,
      create,
      delete: remove,
    },
  };
  return { prisma, update, create, remove };
}

describe('rulePageWhere（getMany 白名单硬边界）', () => {
  it('事件白名单恒在 AND 外层；调用方条件只作 AND 收窄（含货规则与顾客规则）', () => {
    const where = rulePageWhere({ enabled: true });
    expect(where.AND).toEqual([{ enabled: true }]);
    expect(where.eventType).toEqual({
      in: expect.arrayContaining([
        OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
        OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
        'order.shipped',
      ]),
    });
  });

  it('脏类型 where 不炸（按空对象收窄）', () => {
    expect(rulePageWhere('DROP TABLE').AND).toEqual([{}]);
    expect(rulePageWhere(null).AND).toEqual([{}]);
  });
});

describe('assertRuleConfigurable / updateStaffTaskRule（可改范围守卫）', () => {
  it('货规则行与顾客规则行均放行，update 只写登记字段', async () => {
    const { prisma, update } = prismaWith({ row: GOODS_ROW });
    await updateStaffTaskRule(prisma, 'rule_goods', { enabled: false, delayMinutes: 90 });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rule_goods' },
      data: { enabled: false, delayMinutes: 90 },
    });
  });

  it('切换 (eventType, taskType) 到另一注册组合 → 逻辑字段从 DEF 回填', async () => {
    const { prisma, update } = prismaWith({ row: CUSTOMER_ROW });
    const target = STAFF_TASK_RULE_DEFS.find(
      (d) =>
        d.eventType === OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED &&
        d.taskType === 'REPURCHASE_REMIND',
    )!;
    await updateStaffTaskRule(prisma, 'rule_1', {
      eventType: target.eventType,
      taskType: target.taskType,
      titleTemplate: '自定义复购跟进',
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rule_1' },
      data: expect.objectContaining({
        eventType: target.eventType,
        taskType: target.taskType,
        action: target.action,
        subjectType: target.subjectType,
        priority: target.priority,
        titleTemplate: '自定义复购跟进',
        name: target.name,
      }),
    });
  });

  it('未注册的 (eventType, taskType) 组合 → BAD_REQUEST，不落 update', async () => {
    const { prisma, update } = prismaWith({ row: CUSTOMER_ROW });
    await expect(
      updateStaffTaskRule(prisma, 'rule_1', {
        eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
        taskType: 'SKIN_TEST_VISIT',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(update).not.toHaveBeenCalled();
  });

  it('切换到已被其他行占用的组合同 → CONFLICT，不落 update', async () => {
    const { prisma, update } = prismaWith({
      row: CUSTOMER_ROW,
      duplicate: { id: 'rule_other' },
    });
    await expect(
      updateStaffTaskRule(prisma, 'rule_1', {
        eventType: 'order.shipped',
        taskType: 'SHIPMENT_FOLLOWUP',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(update).not.toHaveBeenCalled();
  });

  it('事件不在白名单 → FORBIDDEN', async () => {
    const { prisma } = prismaWith({ row: { ...CUSTOMER_ROW, eventType: 'staff.deactivated' } });
    await expect(updateStaffTaskRule(prisma, 'rule_1', { enabled: false })).rejects.toThrow(
      TRPCError,
    );
  });

  it('行不存在 → NotFound（不泄露存在性语义与任务面同款）', async () => {
    const { prisma, update } = prismaWith({ row: null });
    await expect(updateStaffTaskRule(prisma, 'rule_x', { enabled: false })).rejects.toThrow(
      NotFoundBusinessException,
    );
    expect(update).not.toHaveBeenCalled();
    expect(() => assertRuleConfigurable(null, 'rule_x')).toThrow(NotFoundBusinessException);
  });
});

describe('createStaffTaskRule（新增登记行）', () => {
  const baseInput = {
    eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
    taskType: 'NEW_CUSTOMER_VISIT' as const,
    enabled: true,
    delayMinutes: 2880,
    titleTemplate: '{{customerName}} 首次领取积分，请做新客回访',
    assignTo: 'EXPERT' as const,
  };

  it('已注册组合 → 新增登记行，逻辑字段从 DEF 回填（action/subjectType/closeTaskTypes 等）', async () => {
    const { prisma, create } = prismaWith({ row: null });
    await createStaffTaskRule(prisma, baseInput);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: baseInput.eventType,
        taskType: baseInput.taskType,
        action: 'CREATE',
        subjectType: 'USER',
        delayMinutes: 2880,
        assignTo: 'EXPERT',
        priority: 20,
        name: '新客回访 → 首次领分 1 天后',
      }),
    });
  });

  it('同组合已有登记行 → CONFLICT', async () => {
    const { prisma, create } = prismaWith({ row: null, duplicate: { id: 'existing' } });
    await expect(createStaffTaskRule(prisma, baseInput)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('未注册组合 → BAD_REQUEST', async () => {
    const { prisma, create } = prismaWith({ row: null });
    await expect(
      createStaffTaskRule(prisma, { ...baseInput, taskType: 'SKIN_TEST_VISIT' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(create).not.toHaveBeenCalled();
  });

  it('CLOSE 规则（taskType=null）可新增，action 从 DEF 回填', async () => {
    const { prisma, create } = prismaWith({ row: null });
    await createStaffTaskRule(prisma, {
      ...baseInput,
      eventType: OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
      taskType: null,
      assignTo: 'STORE',
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
        taskType: null,
        action: 'CLOSE',
        subjectType: 'TRANSFER',
      }),
    });
  });
});

describe('deleteStaffTaskRule（删除登记行回落默认）', () => {
  it('已注册组合行删除 → restoredToDefault=true', async () => {
    const { prisma, remove } = prismaWith({ row: GOODS_ROW });
    await expect(deleteStaffTaskRule(prisma, 'rule_goods')).resolves.toEqual({
      id: 'rule_goods',
      restoredToDefault: true,
    });
    expect(remove).toHaveBeenCalledWith({ where: { id: 'rule_goods' } });
  });

  it('越界行不可删（FORBIDDEN）', async () => {
    const { prisma, remove } = prismaWith({
      row: { ...GOODS_ROW, eventType: 'staff.deactivated' },
    });
    await expect(deleteStaffTaskRule(prisma, 'rule_goods')).rejects.toThrow(TRPCError);
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('UpdateStaffTaskRuleSchema / CreateStaffTaskRuleSchema', () => {
  it('登记字段合法通过；titleTemplate/name 前后空格收敛', () => {
    const parsed = UpdateStaffTaskRuleSchema.parse({
      name: '  我的规则  ',
      enabled: true,
      delayMinutes: 1440,
      titleTemplate: '  {{customerName}} 首次领取积分，请做新客回访  ',
      assignTo: 'EXPERT',
      eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
      taskType: 'NEW_CUSTOMER_VISIT',
    });
    expect(parsed.titleTemplate).toBe('{{customerName}} 首次领取积分，请做新客回访');
    expect(parsed.name).toBe('我的规则');
  });

  it('引擎逻辑字段 strict 拒绝（不做规则逻辑编辑器）', () => {
    expect(() => UpdateStaffTaskRuleSchema.parse({ action: 'CLOSE' })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ closeTaskTypes: ['RETURN_VISIT'] })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ priority: 99 })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ subjectType: 'ORDER' })).toThrow();
  });

  it('delayMinutes 越界 / assignTo 枚举外 / 空标题拒绝', () => {
    expect(() => UpdateStaffTaskRuleSchema.parse({ delayMinutes: -1 })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ delayMinutes: 129_601 })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ assignTo: 'SELF' })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ titleTemplate: '   ' })).toThrow();
  });

  it('Create 必填字段校验（缺 eventType/delay/title/assignTo 拒绝）', () => {
    expect(() =>
      CreateStaffTaskRuleSchema.parse({
        eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
        delayMinutes: 0,
        titleTemplate: 'x',
        assignTo: 'STORE',
      }),
    ).not.toThrow();
    expect(() => CreateStaffTaskRuleSchema.parse({ eventType: 'not.registered' })).toThrow();
    expect(() =>
      CreateStaffTaskRuleSchema.parse({
        eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
        delayMinutes: 0,
        titleTemplate: '   ',
        assignTo: 'STORE',
      }),
    ).toThrow();
  });
});
