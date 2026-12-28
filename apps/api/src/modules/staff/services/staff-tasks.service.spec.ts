import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { StaffTasksService, dayRange, monthRange, pctOf } from './staff-tasks.service';
import { StaffStatsResponseSchema } from '@meiliclub/shared';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M5-T 角色×任务矩阵 + stats 形态 spec：
 * - create：SELF 403 / 类型白名单 422 / STORE 出店 422 / DEALER 出辖区 422 / HQ 通过；
 * - 范围标记与 storeId 一律服务端解析（dealerPath 落完整上级链，上级 DEALER 可见）；
 * - stats：SELF 个人型 / STORE 个人型+按员工 rows / DEALER 按门店 rows，响应过 shared 契约。
 */
function staff(scope: StaffIdentity['scope'], over: Partial<StaffIdentity> = {}): StaffIdentity {
  return {
    accountId: 'acct_mgr',
    staffExtId: 12,
    scope,
    dealerId: 88,
    name: '张小丽',
    identities: [],
    ...over,
  };
}

/** 影子行（staff_accounts）；dealerPath = 票 org.path 完整链 root→leaf */
function accountRow(over: Record<string, unknown> = {}) {
  return {
    id: 'acct_target',
    staffExtId: 301,
    name: '王倩',
    dealerId: 88,
    dealerPath: [1, 55, 88],
    isStore: true,
    isActive: true,
    roles: ['美导'],
    ...over,
  };
}

/** 一物一码 dealer 链：1 → 55 → 88（门店）→ 下级节点按需 */
const DEALER_CHAIN: Record<number, { externalId: number; parentExternalId: number | null }> = {
  1: { externalId: 1, parentExternalId: null },
  55: { externalId: 55, parentExternalId: 1 },
  88: { externalId: 88, parentExternalId: 55 },
  120: { externalId: 120, parentExternalId: 88 },
  200: { externalId: 200, parentExternalId: 55 }, // 55 的另一分支：不在 88 辖区
};

function setup(
  opts: {
    account?: Record<string, unknown> | null;
    expert?: Record<string, unknown> | null;
    storeId?: string | null;
  } = {},
) {
  const copilotTask = {
    create: vi.fn(async ({ data }: any) => ({ id: 't_new', ...data })),
    count: vi.fn(async () => 0),
    groupBy: vi.fn(async () => []),
    findMany: vi.fn(async () => []),
  };
  const staffAccount = {
    findUnique: vi.fn(async () =>
      opts.account === null ? null : (opts.account ?? accountRow() ?? null),
    ),
    findMany: vi.fn(async () => []),
  };
  const store = {
    findUnique: vi.fn(async ({ where }: any) =>
      where?.externalId ? { id: opts.storeId ?? 'store_1' } : null,
    ),
  };
  const storeStaff = {
    findUnique: vi.fn(async () => opts.expert ?? null),
    findMany: vi.fn(async () => []),
  };
  const dealer = {
    findUnique: vi.fn(async ({ where }: any) => DEALER_CHAIN[where?.externalId] ?? null),
    findMany: vi.fn(async () => []),
  };
  const contact = {
    findFirst: vi.fn(async () => null),
  };
  const prisma: any = { copilotTask, staffAccount, store, storeStaff, dealer, contact };
  const scope: any = { with: vi.fn((_s, extra = {}) => ({ surface: 'STAFFAPP', ...extra })) };
  const ai: any = {};
  const audit: any = { recordRun: vi.fn(async () => undefined) };
  const memories: any = { listInjectableForUser: vi.fn(async () => []) };
  const userProfile: any = { buildMemorySection: vi.fn(async () => undefined) };
  const compliance: any = { checkWords: vi.fn(() => ({ ok: true })) };
  const service = new StaffTasksService(
    prisma,
    scope,
    ai,
    audit,
    memories,
    userProfile,
    compliance,
  );
  return {
    service,
    prisma,
    copilotTask,
    staffAccount,
    store,
    storeStaff,
    dealer,
    contact,
    scope,
    audit,
    compliance,
  };
}

describe('StaffTasksService.create（M5-T 角色矩阵收窄）', () => {
  // StaffCreateTaskInput 是 zod 输出类型：带 default 的字段（subjectType/priority）也是必填
  const baseInput = {
    title: '回访王女士',
    taskType: 'STAFF_FOLLOW_UP',
    subjectType: 'OTHER',
    priority: 0,
  } as const;

  it('SELF 一刀切 403（含 STAFF_FOLLOW_UP；拍板维持禁建）', async () => {
    const { service } = setup();
    await expect(service.create(staff('SELF'), { ...baseInput })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('矩阵外类型 422：STORE 建 RECEIVE_PENDING（强类型任务只由事件规则生成）', async () => {
    const { service } = setup();
    await expect(
      service.create(staff('STORE'), { ...baseInput, taskType: 'RECEIVE_PENDING' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('HQ 建矩阵外类型同样 422', async () => {
    const { service } = setup();
    await expect(
      service.create(staff('HQ'), { ...baseInput, taskType: 'RETURN_VISIT' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('STORE 无目标：范围标记服务端落本店（dealerPath=完整上级链 + storeId 解析本店）', async () => {
    const { service, copilotTask } = setup();
    const task = await service.create(staff('STORE'), { ...baseInput });
    expect(task.taskType).toBe('STAFF_FOLLOW_UP');
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.surface).toBe('STAFFAPP');
    expect(data.sourceType).toBe('STAFF_MANUAL');
    expect(data.dealerExternalId).toBe(88);
    expect(data.dealerPath).toEqual([1, 55, 88]);
    expect(data.storeId).toBe('store_1');
    // 客户端传的 storeId 被忽略（服务端解析）
  });

  it('STORE 指派出店员工 422（目标影子行 dealerId 不在本店）', async () => {
    const { service } = setup({ account: accountRow({ dealerId: 99, dealerPath: [1, 55, 99] }) });
    await expect(
      service.create(staff('STORE'), { ...baseInput, staffAccountId: 'acct_target' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('STORE 指派本店员工通过，范围标记取目标影子行', async () => {
    const { service, copilotTask } = setup();
    const task = await service.create(staff('STORE'), {
      ...baseInput,
      staffAccountId: 'acct_target',
    });
    expect(task.staffAccountId).toBe('acct_target');
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBe(88);
    expect(data.dealerPath).toEqual([1, 55, 88]);
    expect(data.storeId).toBe('store_1');
  });

  it('STORE 指派其他门店的美容师 422（storeStaff.storeExternalId 出店）', async () => {
    const { service } = setup({
      account: null, // 影子行无此 staffExtId → 走 storeStaff 域
      expert: { externalId: 301, storeExternalId: 99, storeId: 's9', isActive: true },
    });
    await expect(
      service.create(staff('STORE'), { ...baseInput, beauticianExternalId: 301 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('STORE 指派本店美容师（storeStaff 域回落解析）通过并落门店标记', async () => {
    const { service, copilotTask } = setup({
      expert: { externalId: 301, storeExternalId: 88, storeId: 'store_1', isActive: true },
      account: null, // 影子行查不到（美容师没登录过）→ 走 storeStaff 回落
    });
    const task = await service.create(staff('STORE'), { ...baseInput, beauticianExternalId: 301 });
    expect(task.beauticianExternalId).toBe(301);
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBe(88);
    expect(data.storeId).toBe('store_1');
  });

  it('DEALER 派出辖区 422（目标节点不在本级子树）', async () => {
    const { service } = setup();
    await expect(
      service.create(staff('DEALER'), { ...baseInput, dealerExternalId: 200 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('DEALER 派下级门店通过，dealerPath 落上级链（本级 88 可见）', async () => {
    const { service, copilotTask } = setup();
    await service.create(staff('DEALER', { dealerId: 55 }), {
      ...baseInput,
      dealerExternalId: 120,
    });
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBe(120);
    expect(data.dealerPath).toEqual([1, 55, 88, 120]);
  });

  it('HQ 显式 dealerExternalId 保留（任意辖区），dealerPath 落上级链', async () => {
    const { service, copilotTask } = setup();
    await service.create(staff('HQ', { dealerId: 1 }), { ...baseInput, dealerExternalId: 88 });
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBe(88);
    expect(data.dealerPath).toEqual([1, 55, 88]);
  });

  it('HQ 显式 storeId 保留但须合法（不存在 → 422）', async () => {
    const { service } = setup();
    await expect(
      service.create(staff('HQ', { dealerId: 1 }), { ...baseInput, storeId: 'nope' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('HQ 无目标：不落范围标记（全辖区可见）', async () => {
    const { service, copilotTask } = setup();
    await service.create(staff('HQ', { dealerId: 1 }), { ...baseInput });
    const data = copilotTask.create.mock.calls[0][0].data;
    expect(data.dealerExternalId).toBeNull();
    expect(data.dealerPath).toBe(Prisma.JsonNull);
    expect(data.storeId).toBeNull();
  });
});

describe('StaffTasksService.reschedule（角色权限对齐 create/urge）', () => {
  const existingTask = {
    id: 'task_1',
    title: '回访王女士',
    taskType: 'STAFF_FOLLOW_UP',
    status: 'PENDING',
    sourceType: null,
    sourceId: null,
    subjectType: 'OTHER',
    subjectRef: null,
    priority: 0,
    triggerAt: new Date('2026-12-10T02:00:00.000Z'),
    doneAt: null,
    outcome: null,
    actionKey: null,
    actionParams: null,
    payload: { suggestText: '保留话术' },
    staffAccountId: 'acct_mgr',
    beauticianExternalId: null,
    dealerExternalId: 88,
    storeId: 'store_1',
    userId: null,
    contactId: null,
  };

  function setupReschedule() {
    const res = setup();
    const newDate = new Date('2026-12-18T02:00:00.000Z');
    (res.copilotTask as any).findFirst = vi.fn(async () => existingTask);
    (res.copilotTask as any).update = vi.fn(async () => ({ ...existingTask, triggerAt: newDate }));
    return { ...res, newDate };
  }

  it('SELF 一刀切 403（与 create/urge 角色矩阵及 reschedule_task 工具口径一致）', async () => {
    const { service, copilotTask, newDate } = setupReschedule();
    await expect(
      service.reschedule(staff('SELF'), 'task_1', { triggerAt: newDate, reason: '改到下周' }),
    ).rejects.toThrow(ForbiddenException);
    expect((copilotTask as any).findFirst).not.toHaveBeenCalled();
    expect((copilotTask as any).update).not.toHaveBeenCalled();
  });

  it('STORE 改期通过：更新 triggerAt 并合并 rescheduleReason，保留 payload 既有话术缓存', async () => {
    const { service, copilotTask, newDate } = setupReschedule();
    await service.reschedule(staff('STORE'), 'task_1', { triggerAt: newDate, reason: '顾客出差' });
    expect((copilotTask as any).update).toHaveBeenCalledWith({
      where: { id: 'task_1' },
      data: {
        triggerAt: newDate,
        payload: { suggestText: '保留话术', rescheduleReason: '顾客出差' },
      },
    });
  });
});

describe('StaffTasksService.get（详情补 externalUserId）', () => {
  const baseRow = {
    id: 'task_1',
    title: '回访王女士',
    taskType: 'NEW_CUSTOMER_VISIT',
    status: 'PENDING',
    sourceType: null,
    sourceId: null,
    subjectType: 'USER',
    subjectRef: null,
    priority: 0,
    triggerAt: new Date('2026-12-10T02:00:00.000Z'),
    doneAt: null,
    outcome: null,
    actionKey: null,
    actionParams: null,
    payload: null,
    staffAccountId: 'acct_mgr',
    beauticianExternalId: null,
    dealerExternalId: 88,
    storeId: 'store_1',
    userId: 'u_1' as string | null,
    contactId: null,
  };

  it('关联顾客有 Contact → 返回 Contact.externalUserId', async () => {
    const { service, copilotTask, contact } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => baseRow);
    contact.findFirst.mockResolvedValueOnce({ externalUserId: 'wm_ext_1' });
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.id).toBe('task_1');
    expect(res.externalUserId).toBe('wm_ext_1');
    expect(contact.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u_1', externalUserId: { not: null } },
      select: { externalUserId: true },
    });
  });

  it('有 userId 但无 Contact / externalUserId 为空 → ""', async () => {
    const { service, copilotTask, contact } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => baseRow);
    contact.findFirst.mockResolvedValueOnce(null);
    expect((await service.get(staff('STORE'), 'task_1')).externalUserId).toBe('');

    contact.findFirst.mockResolvedValueOnce({ externalUserId: null });
    expect((await service.get(staff('STORE'), 'task_1')).externalUserId).toBe('');
  });

  it('任务无 userId → "" 且不查 Contact', async () => {
    const { service, copilotTask, contact } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => ({ ...baseRow, userId: null }));
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.externalUserId).toBe('');
    expect(contact.findFirst).not.toHaveBeenCalled();
  });
});

describe('StaffTasksService.stats（M5-T 契约形态）', () => {
  function setupStats(impls: {
    count?: any;
    groupBy?: any;
    findMany?: any;
    accountFindMany?: any;
    storeStaffFindMany?: any;
    dealerFindMany?: any;
    storeId?: string;
  }) {
    const copilotTask = {
      count: vi.fn(impls.count ?? (async () => 0)),
      groupBy: vi.fn(impls.groupBy ?? (async () => [])),
      findMany: vi.fn(impls.findMany ?? (async () => [])),
    };
    const staffAccount = {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(impls.accountFindMany ?? (async () => [])),
    };
    const store = {
      findUnique: vi.fn(async () => ({ id: impls.storeId ?? 'store_1' })),
    };
    const storeStaff = {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(impls.storeStaffFindMany ?? (async () => [])),
    };
    const dealer = {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(impls.dealerFindMany ?? (async () => [])),
    };
    const prisma: any = { copilotTask, staffAccount, store, storeStaff, dealer };
    // tier 感知 stub：镜像真实 DEALER 口径（本级 dealerExternalId 或 dealerPath 链）
    const scope: any = {
      with: vi.fn((s: StaffIdentity, extra = {}) =>
        s.scope === 'DEALER'
          ? {
              surface: 'STAFFAPP',
              ...extra,
              OR: [
                { dealerExternalId: s.dealerId },
                { dealerPath: { array_contains: [s.dealerId] } },
              ],
            }
          : { surface: 'STAFFAPP', ...extra },
      ),
    };
    const service = new StaffTasksService(
      prisma,
      scope,
      {} as any,
      {
        recordRun: vi.fn(),
      } as any,
      { listInjectableForUser: vi.fn(async () => []) } as any,
      { buildMemorySection: vi.fn(async () => undefined) } as any,
      { checkWords: vi.fn(() => ({ ok: true })) } as any,
    );
    return { service, copilotTask, scope };
  }

  /** count 实现：按 where 特征分桶（与 service 组装的 where 键咬合） */
  function statCount(
    over: Partial<
      Record<
        'done' | 'total' | 'repurchase' | 'today' | 'completed' | 'pending' | 'monthly',
        number
      >
    >,
  ) {
    return async ({ where }: any) => {
      const s = JSON.stringify(where);
      if (s.includes('REPURCHASED')) return over.repurchase ?? 2;
      if (s.includes('doneAt')) return over.completed ?? 3;
      // 工作池上再叠 status=DONE → done 计数；纯工作池 → total
      if (s.includes('"in"') && s.includes('"status":"DONE"')) return over.done ?? 3;
      if (s.includes('"in"')) return over.total ?? 8; // 工作池（PENDING+DONE）
      if (s.includes('createdAt')) return over.monthly ?? 9;
      if (s.includes('triggerAt')) return over.today ?? 5;
      return over.pending ?? 5;
    };
  }

  it('SELF：个人型 summary {type:self,done,total,foot} + monthly 四计数', async () => {
    const { service } = setupStats({
      count: statCount({}),
    });
    const res = await service.stats(staff('SELF'));
    expect(res.summary).toEqual({
      type: 'self',
      title: '我的任务',
      done: 3,
      total: 8,
      foot: '复购 2 单',
    });
    expect(res.monthly).toEqual({
      todayTasks: 5,
      completedTasks: 3,
      pendingTasks: 5,
      monthlyTasks: 9,
    });
    expect(() => StaffStatsResponseSchema.parse(res)).not.toThrow();
  });

  it('STORE：个人型 + 按员工 rows（本店全量聚合；无主任务不进 rows）', async () => {
    const { service } = setupStats({
      count: statCount({}),
      groupBy: vi.fn(async () => [
        { staffAccountId: 'a1', beauticianExternalId: null, status: 'DONE', _count: { _all: 2 } },
        {
          staffAccountId: 'a2',
          beauticianExternalId: null,
          status: 'PENDING',
          _count: { _all: 1 },
        },
        { staffAccountId: null, beauticianExternalId: 301, status: 'PENDING', _count: { _all: 1 } },
        {
          staffAccountId: null,
          beauticianExternalId: null,
          status: 'PENDING',
          _count: { _all: 1 },
        },
      ]),
      accountFindMany: vi.fn(async () => [
        { id: 'a1', staffExtId: 11, name: '王倩', roles: ['美导'] },
        { id: 'a2', staffExtId: 12, name: '李婷', roles: [] },
      ]),
      storeStaffFindMany: vi.fn(async () => [{ externalId: 301, name: '周敏' }]),
    });
    const res = await service.stats(staff('STORE'));
    expect(res.summary.type).toBe('self');
    expect(res.summary.rows).toEqual(
      expect.arrayContaining([
        { name: '王倩', sub: '美导', todo: 0, done: 2, pct: 100 },
        { name: '李婷', sub: '员工', todo: 1, done: 0, pct: 0 },
        { name: '周敏', sub: '美容师', todo: 1, done: 0, pct: 0 },
      ]),
    );
    expect(res.summary.rows).toHaveLength(3); // 无主任务不计入 people rows
    expect(() => StaffStatsResponseSchema.parse(res)).not.toThrow();
  });

  it('DEALER：按门店聚合 rows（channel_dealers 解析门店名 + 店长快照）', async () => {
    const { service } = setupStats({
      count: statCount({}),
      groupBy: vi.fn(async () => [
        { dealerExternalId: 88, status: 'PENDING', _count: { _all: 4 } },
        { dealerExternalId: 88, status: 'DONE', _count: { _all: 2 } },
        { dealerExternalId: 120, status: 'DONE', _count: { _all: 3 } },
        { dealerExternalId: null, status: 'DONE', _count: { _all: 1 } },
      ]),
      dealerFindMany: vi.fn(async () => [
        { externalId: 88, name: '拱墅店', level: '门店' },
        { externalId: 120, name: '华东区', level: '地区' },
      ]),
      accountFindMany: vi.fn(async () => [{ dealerId: 88, name: '黄敏' }]),
    });
    const res = await service.stats(staff('DEALER'));
    expect(res.summary).toMatchObject({ type: 'people', title: '按门店汇总' });
    expect(res.summary.rows).toEqual([
      { name: '拱墅店', sub: '店长 黄敏', todo: 4, done: 2, pct: 33.3 },
      { name: '华东区', sub: '地区', todo: 0, done: 3, pct: 100 },
    ]);
    expect(() => StaffStatsResponseSchema.parse(res)).not.toThrow();
  });

  it('HQ：全量按门店聚合（people 型）', async () => {
    const { service } = setupStats({
      count: statCount({}),
      groupBy: vi.fn(async () => [{ dealerExternalId: 88, status: 'DONE', _count: { _all: 6 } }]),
      dealerFindMany: vi.fn(async () => [{ externalId: 88, name: '拱墅店', level: '门店' }]),
    });
    const res = await service.stats(staff('HQ'));
    expect(res.summary.type).toBe('people');
    expect(res.summary.rows?.[0]).toMatchObject({ name: '拱墅店', todo: 0, done: 6, pct: 100 });
  });

  it('DEALER people 聚合走列表范围（本级+下级），个人 monthly 同口径', async () => {
    const { service, copilotTask, scope } = setupStats({ count: statCount({}) });
    await service.stats(staff('DEALER'));
    // groupBy（门店聚合）与 monthly/summary 计数都过 scope.with
    expect(scope.with).toHaveBeenCalled();
    const groupWhere = (copilotTask.groupBy.mock.calls[0][0] as any).where;
    expect(JSON.stringify(groupWhere)).toContain('STAFFAPP');
    expect(JSON.stringify(groupWhere)).toContain('dealerPath');
  });
});

describe('stats 时间/比率纯函数', () => {
  it('dayRange/monthRange 自然日与自然月边界（服务器时区）', () => {
    const d = new Date(2026, 11, 8, 10, 30); // 本地 2026-12-08 10:30
    const day = dayRange(d);
    expect(day.start.getFullYear()).toBe(2026);
    expect(day.start.getMonth()).toBe(11);
    expect(day.start.getDate()).toBe(8);
    expect(day.start.getHours()).toBe(0);
    expect(day.end.getDate()).toBe(9);
    const month = monthRange(d);
    expect(month.start.getDate()).toBe(1);
    expect(month.end.getMonth()).toBe(0); // 次年 1 月 1 日
    expect(month.end.getFullYear()).toBe(2027);
  });

  it('pctOf：1 位小数；分母 0 → 0', () => {
    expect(pctOf(4, 2)).toBe(33.3);
    expect(pctOf(0, 3)).toBe(100);
    expect(pctOf(0, 0)).toBe(0);
  });
});

describe('StaffTasksService.script（M3-C 上下文注入 + 违禁词）', () => {
  const taskRow = {
    id: 'task_1',
    title: '回访王女士',
    taskType: 'NEW_CUSTOMER_VISIT',
    status: 'PENDING',
    sourceType: null,
    sourceId: null,
    subjectType: 'OTHER',
    subjectRef: null,
    priority: 0,
    triggerAt: new Date('2026-12-09T00:00:00Z'),
    doneAt: null,
    outcome: null,
    actionKey: null,
    actionParams: null,
    payload: null,
    staffAccountId: 'acc1',
    beauticianExternalId: null,
    dealerExternalId: 3,
    storeId: null,
    userId: 'u_1',
    contactId: null,
  };

  function scriptSetup(
    over: {
      aiTexts?: string[];
      aiDegraded?: boolean;
      banned?: string[][];
    } = {},
  ) {
    const copilotTask = {
      findFirst: vi.fn(async () => taskRow),
      findMany: vi.fn(async () => []),
      update: vi.fn().mockResolvedValue(taskRow),
      updateMany: vi.fn(async () => ({ count: 1 })),
      count: vi.fn(async () => 0),
      groupBy: vi.fn(async () => []),
    };
    const prisma: any = {
      copilotTask,
      staffAccount: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      store: { findUnique: vi.fn(async () => null) },
      storeStaff: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      dealer: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      user: {
        findUnique: vi.fn(async () => ({
          nickname: '王女士',
          pointsBalance: 320,
          level: { name: '黄金' },
        })),
      },
      channelBinding: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      order: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) },
      contact: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    };
    const scope: any = { with: vi.fn((_, extra = {}) => ({ surface: 'STAFFAPP', ...extra })) };
    const texts = [...(over.aiTexts ?? ['您好呀'])];
    const degraded = over.aiDegraded ?? false;
    const ai: any = {
      generate: vi.fn(async () => ({ text: texts.shift() ?? '兜底', degraded })),
    };
    const audit: any = { recordRun: vi.fn(async () => undefined) };
    const memories: any = { listInjectableForUser: vi.fn(async () => []) };
    const userProfile: any = { buildMemorySection: vi.fn(async () => undefined) };
    const banned = over.banned ?? [];
    let checkIdx = 0;
    const compliance: any = {
      checkWords: vi.fn((text: string) =>
        banned[checkIdx++]?.some((w) => text.includes(w))
          ? { ok: false, words: banned[checkIdx - 1] }
          : { ok: true },
      ),
    };
    const service = new StaffTasksService(
      prisma,
      scope,
      ai,
      audit,
      memories,
      userProfile,
      compliance,
    );
    return { service, copilotTask, ai, compliance, memories, userProfile };
  }

  it('挂靠顾客的任务：注入顾客要点（含昵称/等级），上下文不含手机号', async () => {
    const { service, ai, userProfile } = scriptSetup({ aiTexts: ['王女士您好'] });
    const res = await service.script(
      {
        accountId: 'acc1',
        staffExtId: 11,
        scope: 'STORE',
        dealerId: 3,
        name: '张小丽',
        identities: [],
      },
      'task_1',
    );
    expect(res).toMatchObject({ script: '王女士您好', cached: false, degraded: false });
    const systemPrompt = ai.generate.mock.calls[0][0].systemPrompt as string;
    expect(systemPrompt).toContain('顾客要点');
    expect(systemPrompt).toContain('王女士');
    expect(systemPrompt).toContain('黄金');
    expect(systemPrompt).not.toContain('phone');
    expect(userProfile.buildMemorySection).toHaveBeenCalledWith('u_1', expect.anything());
  });

  it('缓存命中不再调模型', async () => {
    const s = scriptSetup({});
    s.copilotTask.findFirst.mockResolvedValueOnce({
      ...taskRow,
      payload: { suggestText: '缓存话术' },
    });
    const res = await s.service.script(
      {
        accountId: 'acc1',
        staffExtId: 11,
        scope: 'STORE',
        dealerId: 3,
        name: '张小丽',
        identities: [],
      },
      'task_1',
    );
    expect(res).toEqual({ script: '缓存话术', cached: true, degraded: false });
    expect(s.ai.generate).not.toHaveBeenCalled();
  });

  it('违禁词命中 → 重写一次通过（缓存改写后文案）', async () => {
    const { service, ai, compliance, copilotTask } = scriptSetup({
      aiTexts: ['特效药般神奇的话术', '温和修护的话术'],
      banned: [['特效药'], []],
    });
    const res = await service.script(
      {
        accountId: 'acc1',
        staffExtId: 11,
        scope: 'STORE',
        dealerId: 3,
        name: '张小丽',
        identities: [],
      },
      'task_1',
    );
    expect(res.script).toBe('温和修护的话术');
    expect(ai.generate).toHaveBeenCalledTimes(2);
    expect(ai.generate.mock.calls[1][0].userContent as string).toContain('bannedWords');
    expect(compliance.checkWords).toHaveBeenCalledTimes(2);
    expect(copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestText: '温和修护的话术',
    });
  });

  it('重写后仍命中 → 422 且不写缓存', async () => {
    const { service, copilotTask } = scriptSetup({
      aiTexts: ['特效药般神奇', '依旧特效药'],
      banned: [['特效药'], ['特效药']],
    });
    await expect(
      service.script(
        {
          accountId: 'acc1',
          staffExtId: 11,
          scope: 'STORE',
          dealerId: 3,
          name: '张小丽',
          identities: [],
        },
        'task_1',
      ),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(copilotTask.update).not.toHaveBeenCalled();
  });

  it('改写轮模型降级 → 退静态模板且写缓存（不判违规）', async () => {
    const { service, ai } = scriptSetup({ aiTexts: ['特效药般神奇'], banned: [['特效药']] });
    ai.generate
      .mockImplementationOnce(async () => ({ text: '特效药般神奇', degraded: false }))
      .mockImplementationOnce(async () => ({ text: '兜底模板', degraded: true }));
    const res = await service.script(
      {
        accountId: 'acc1',
        staffExtId: 11,
        scope: 'STORE',
        dealerId: 3,
        name: '张小丽',
        identities: [],
      },
      'task_1',
    );
    expect(res).toMatchObject({ script: '兜底模板', degraded: true });
  });
});
