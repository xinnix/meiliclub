import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { NotFoundBusinessException } from '../../../core/exceptions';
import {
  UpdateStaffTaskRuleSchema,
  assertRuleConfigurable,
  customerRulePageWhere,
  updateStaffTaskRule,
} from './staff-task-rule.router';

/**
 * 员工任务规则配置路由（M4-A 拍板④ 开关+参数级）：
 * - 可配范围硬边界：顾客回访类白名单内可见/可改，货规则行不可见（getMany where）
 *   亦不可改（update 守卫，防直连 API 绕过页面）；
 * - update 只收四个可配字段，逻辑字段（action/taskType/closeTaskTypes）strict 拒绝；
 * - 权限 403 由 permissionProcedure('stafftaskrule', read|update) 通用中间件强制
 *   （与全部 admin 路由同款，权限种子见 seed.ts + admin-nav GRANT_GROUPS）。
 */

const CUSTOMER_ROW = { id: 'rule_1', eventType: 'customer.points_claimed' };
const GOODS_ROW = { id: 'rule_goods', eventType: 'transfer.dispatched' };

function prismaWith(row: Record<string, unknown> | null) {
  const update = vi.fn(async ({ data }: any) => ({ ...CUSTOMER_ROW, ...data }));
  const prisma: any = {
    staffTaskRule: {
      findUnique: vi.fn(async () => row),
      update,
    },
  };
  return { prisma, update };
}

describe('customerRulePageWhere（getMany 白名单硬边界）', () => {
  it('事件白名单恒在 AND 外层；调用方条件只作 AND 收窄', () => {
    const where = customerRulePageWhere({ enabled: true });
    expect(where.AND).toEqual([{ enabled: true }]);
    expect(where.eventType).toEqual({
      in: expect.arrayContaining(['customer.points_claimed', 'order.shipped']),
    });
  });

  it('脏类型 where 不炸（按空对象收窄）', () => {
    expect(customerRulePageWhere('DROP TABLE').AND).toEqual([{}]);
    expect(customerRulePageWhere(null).AND).toEqual([{}]);
  });
});

describe('assertRuleConfigurable / updateStaffTaskRule（可改范围守卫）', () => {
  it('顾客类规则行放行，update 只写四个可配字段', async () => {
    const { prisma, update } = prismaWith(CUSTOMER_ROW);
    await updateStaffTaskRule(prisma, 'rule_1', { enabled: false, delayMinutes: 90 });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rule_1' },
      data: { enabled: false, delayMinutes: 90 },
    });
  });

  it('货规则行（transfer 族）→ FORBIDDEN，不落 update（越界直改被服务端拒绝）', async () => {
    const { prisma, update } = prismaWith(GOODS_ROW);
    await expect(updateStaffTaskRule(prisma, 'rule_goods', { enabled: false })).rejects.toThrow(
      TRPCError,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('行不存在 → NotFound（不泄露存在性语义与任务面同款）', async () => {
    const { prisma, update } = prismaWith(null);
    await expect(updateStaffTaskRule(prisma, 'rule_x', { enabled: false })).rejects.toThrow(
      NotFoundBusinessException,
    );
    expect(update).not.toHaveBeenCalled();
  });
});

describe('UpdateStaffTaskRuleSchema（只放行开关+参数）', () => {
  it('四个可配字段合法通过；titleTemplate 前后空格收敛', () => {
    const parsed = UpdateStaffTaskRuleSchema.parse({
      enabled: true,
      delayMinutes: 1440,
      titleTemplate: '  {{customerName}} 首次领取积分，请做新客回访  ',
      assignTo: 'STORE',
    });
    expect(parsed.titleTemplate).toBe('{{customerName}} 首次领取积分，请做新客回访');
  });

  it('逻辑字段 strict 拒绝（不做规则逻辑编辑器）', () => {
    expect(() =>
      UpdateStaffTaskRuleSchema.parse({ action: 'CLOSE', taskType: 'AFTERSALE_VISIT' }),
    ).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ eventType: 'order.shipped' })).toThrow();
  });

  it('delayMinutes 越界 / assignTo 枚举外 / 空标题拒绝', () => {
    expect(() => UpdateStaffTaskRuleSchema.parse({ delayMinutes: -1 })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ delayMinutes: 129_601 })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ assignTo: 'SELF' })).toThrow();
    expect(() => UpdateStaffTaskRuleSchema.parse({ titleTemplate: '   ' })).toThrow();
  });
});
