import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { createStaffappTask, resolveSurfaceFilter } from './copilot-task.router';

/**
 * M5-T admin 面隔离与员工端任务下发：
 * - getMany surface 过滤（默认 WECOM_SIDEBAR，员工端任务不混进 admin 列表）；
 * - createStaffappTask：目标范围标记服务端解析（影子行 / storeStaff / 显式经销商上溯链）。
 */
describe('resolveSurfaceFilter（admin 列表面隔离）', () => {
  it('缺省恒 WECOM_SIDEBAR（存量默认行为不破坏）', () => {
    expect(resolveSurfaceFilter(undefined, {})).toBe('WECOM_SIDEBAR');
    expect(resolveSurfaceFilter(undefined, { status: 'PENDING' })).toBe('WECOM_SIDEBAR');
  });

  it('显式 surface 参数优先（可查看员工端任务面）', () => {
    expect(resolveSurfaceFilter('STAFFAPP', {})).toBe('STAFFAPP');
    expect(resolveSurfaceFilter('STAFFAPP', { surface: 'WECOM_SIDEBAR' })).toBe('STAFFAPP');
  });

  it('where.surface 兜底尊重调用方条件', () => {
    expect(resolveSurfaceFilter(undefined, { surface: 'STAFFAPP' })).toBe('STAFFAPP');
    // 脏类型不采纳，回落默认
    expect(resolveSurfaceFilter(undefined, { surface: 123 })).toBe('WECOM_SIDEBAR');
  });
});

function setupPrisma(
  opts: {
    account?: Record<string, unknown> | null;
    expert?: Record<string, unknown> | null;
    storeId?: string;
    chain?: Record<number, { externalId: number; parentExternalId: number | null }>;
  } = {},
) {
  const copilotTask = { create: vi.fn(async ({ data }: any) => ({ id: 't_new', ...data })) };
  const staffAccount = {
    findUnique: vi.fn(async () => opts.account ?? null),
  };
  const store = {
    findUnique: vi.fn(async ({ where }: any) =>
      where?.externalId ? { id: opts.storeId ?? 'store_1' } : null,
    ),
  };
  const storeStaff = { findUnique: vi.fn(async () => opts.expert ?? null) };
  const dealer = {
    findUnique: vi.fn(async ({ where }: any) => opts.chain?.[where?.externalId] ?? null),
  };
  const prisma: any = { copilotTask, staffAccount, store, storeStaff, dealer };
  return { prisma, copilotTask, staffAccount, store, storeStaff, dealer };
}

const STAFFAPP_INPUT = {
  surface: 'STAFFAPP',
  taskType: 'STAFF_FOLLOW_UP',
  title: '门店周检跟进',
} as const;

describe('createStaffappTask（admin 下发员工端任务）', () => {
  it('staffAccountId 目标：范围标记取影子行（dealerPath 完整链 + storeId 解析本店）', async () => {
    const { prisma, copilotTask, store } = setupPrisma({
      account: {
        id: 'acct_target',
        name: '王倩',
        dealerId: 88,
        dealerPath: [1, 55, 88],
        isStore: true,
        isActive: true,
      },
    });
    const { id } = await createStaffappTask(prisma, {
      ...STAFFAPP_INPUT,
      staffAccountId: 'acct_target',
    });
    expect(id).toBe('t_new');
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.surface).toBe('STAFFAPP');
    expect(data.sourceType).toBe('ADMIN_MANUAL');
    expect(data.staffAccountId).toBe('acct_target');
    expect(data.dealerExternalId).toBe(88);
    expect(data.dealerPath).toEqual([1, 55, 88]);
    expect(data.storeId).toBe('store_1');
    expect(store.findUnique).toHaveBeenCalled();
  });

  it('目标已停用 → BAD_REQUEST', async () => {
    const { prisma } = setupPrisma({
      account: { id: 'acct_x', dealerId: 88, dealerPath: [88], isStore: true, isActive: false },
    });
    await expect(
      createStaffappTask(prisma, { ...STAFFAPP_INPUT, staffAccountId: 'acct_x' }),
    ).rejects.toThrow(TRPCError);
  });

  it('beauticianExternalId 目标：storeStaff 解析门店节点与 mall storeId', async () => {
    const { prisma, copilotTask } = setupPrisma({
      expert: { externalId: 301, storeExternalId: 88, storeId: 'store_9', isActive: true },
    });
    await createStaffappTask(prisma, { ...STAFFAPP_INPUT, beauticianExternalId: 301 });
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.beauticianExternalId).toBe(301);
    expect(data.dealerExternalId).toBe(88);
    expect(data.storeId).toBe('store_9');
  });

  it('显式 dealerExternalId：dealerPath 落上级链（上级 dealer 可见）', async () => {
    const { prisma, copilotTask } = setupPrisma({
      chain: {
        1: { externalId: 1, parentExternalId: null },
        55: { externalId: 55, parentExternalId: 1 },
        88: { externalId: 88, parentExternalId: 55 },
      },
    });
    await createStaffappTask(prisma, { ...STAFFAPP_INPUT, dealerExternalId: 88 });
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBe(88);
    expect(data.dealerPath).toEqual([1, 55, 88]);
    expect(data.staffAccountId).toBeNull();
  });
});
