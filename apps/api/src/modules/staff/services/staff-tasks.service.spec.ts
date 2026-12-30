import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  StaffTasksService,
  buildCustomerPoints,
  buildScriptFallbacks,
  buildTaskRows,
  dayRange,
  monthRange,
  pctOf,
} from './staff-tasks.service';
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
    findMany: vi.fn(async () => []),
  };
  const user = {
    findUnique: vi.fn(async () => ({
      nickname: '王女士',
      phone: '13812345678',
      pointsBalance: 320,
      level: { name: '黄金' },
    })),
  };
  const channelBinding = {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
  };
  const order = {
    findMany: vi.fn(async () => []),
    groupBy: vi.fn(async () => []),
  };
  const skinReport = { findFirst: vi.fn(async () => null) };
  const prisma: any = {
    copilotTask,
    staffAccount,
    store,
    storeStaff,
    dealer,
    contact,
    user,
    channelBinding,
    order,
    skinReport,
  };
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
    user,
    channelBinding,
    order,
    skinReport,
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

describe('StaffTasksService.get（详情：分类 / rows / points / allowedActions）', () => {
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

  it('顾客类任务：Contact 回退 externalUserId + 脱敏称呼/手机号 + points + 动作白名单', async () => {
    const { service, copilotTask, contact, user } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => baseRow);
    contact.findMany.mockResolvedValueOnce([
      { nickname: '王女士', phone: '13812345678', externalUserId: 'wm_ext_1' },
    ]);
    user.findUnique.mockResolvedValueOnce({
      nickname: null,
      phone: '13812345678',
      pointsBalance: 320,
      level: { name: '黄金' },
    });
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.id).toBe('task_1');
    expect(res.externalUserId).toBe('wm_ext_1');
    expect(res.category).toBe('CUSTOMER');
    expect(res.customerName).toBe('王女士');
    expect(res.phoneMasked).toBe('138****5678');
    expect(res.rows).toEqual([]);
    expect(res.points.length).toBeGreaterThan(0);
    expect(res.points.join('\n')).not.toContain('13812345678');
    expect(res.allowedActions).toEqual({
      complete: true,
      reschedule: true,
      urge: true,
      script: true,
      dial: true,
      chat: true,
    });
    expect(res.resultOptions.map((o) => o.value)).toEqual([
      'NOT_REACHED',
      'CONTACTED',
      'INTERESTED',
      'REPURCHASED',
    ]);
  });

  it('有 userId 但无 Contact / externalUserId 为空 → ""，无手机号 dial=false', async () => {
    const { service, copilotTask, contact, user } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => baseRow);
    contact.findMany.mockResolvedValueOnce([]);
    user.findUnique.mockResolvedValueOnce({
      nickname: '王女士',
      phone: null,
      pointsBalance: 320,
      level: { name: '黄金' },
    });
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.externalUserId).toBe('');
    expect(res.phoneMasked).toBeNull();
    expect(res.allowedActions.dial).toBe(false);
    expect(res.allowedActions.chat).toBe(false);
  });

  it('任务无 userId → 不查 Contact，customerName 回退 payload.customerName', async () => {
    const { service, copilotTask, contact } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => ({
      ...baseRow,
      userId: null,
      payload: { customerName: 'wx_openid_123456' },
    }));
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.externalUserId).toBe('');
    expect(res.customerName).toBeNull(); // wx_ 占位被清洗为 null
    expect(contact.findMany).not.toHaveBeenCalled();
    expect(contact.findFirst).not.toHaveBeenCalled();
  });

  it('货物类任务：category=GOODS、rows 组装、points=[]、script=false、无顾客信息', async () => {
    const { service, copilotTask, contact, user } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => ({
      ...baseRow,
      title: '流转单 TR001 已发出',
      taskType: 'RECEIVE_PENDING',
      subjectType: 'TRANSFER',
      userId: null,
      payload: {
        transferNo: 'TR001',
        fromDealerName: '总部仓',
        toDealerName: '拱墅店',
        productCount: 12,
        boxCount: 2,
        expectedConfirmDays: 3,
        startTime: '2026-12-10 09:00',
        senderName: '  ',
      },
    }));
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.category).toBe('GOODS');
    expect(res.rows).toEqual([
      { label: '流转单号', value: 'TR001' },
      { label: '发货方', value: '总部仓' },
      { label: '收货方', value: '拱墅店' },
      { label: '产品数', value: '12' },
      { label: '箱数', value: '2' },
      { label: '期望确认天数', value: '3 天' },
      { label: '发出时间', value: '2026-12-10 09:00' },
    ]);
    expect(res.points).toEqual([]);
    expect(res.customerName).toBeNull();
    expect(res.phoneMasked).toBeNull();
    expect(res.allowedActions).toMatchObject({
      complete: true,
      script: false,
      dial: false,
      chat: false,
    });
    expect(res.resultOptions.map((o) => o.value)).toEqual([
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ]);
    expect(user.findUnique).not.toHaveBeenCalled();
    expect(contact.findFirst).not.toHaveBeenCalled();
  });

  it('SELF 身份 allowedActions：reschedule/urge=false；已完成任务 complete=false', async () => {
    const { service, copilotTask } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => ({
      ...baseRow,
      taskType: 'STOCK_WARNING',
      subjectType: 'WARNING',
      userId: null,
      status: 'DONE',
      payload: { productName: '精华液', warningKind: 'LOW', dealerName: '拱墅店' },
    }));
    const res = await service.get(staff('SELF'), 'task_1');
    expect(res.category).toBe('GOODS');
    expect(res.allowedActions).toEqual({
      complete: false,
      reschedule: false,
      urge: false,
      script: false,
      dial: false,
      chat: false,
    });
    expect(res.resultOptions[0]).toEqual({ value: 'IN_PROGRESS', label: '进行中' });
  });

  it('PERFORMANCE_DEADLINE → category=PERFORMANCE（优先级高于 USER 主体）', async () => {
    const { service, copilotTask } = setup();
    (copilotTask as any).findFirst = vi.fn(async () => ({
      ...baseRow,
      taskType: 'PERFORMANCE_DEADLINE',
      subjectType: 'USER',
      userId: 'u_1',
      payload: { productName: '冻干粉', codeValue: 'CODE-9', expiryDate: '2026-12-31' },
    }));
    const res = await service.get(staff('STORE'), 'task_1');
    expect(res.category).toBe('PERFORMANCE');
    expect(res.rows).toEqual([
      { label: '商品', value: '冻干粉' },
      { label: '登记码', value: 'CODE-9' },
      { label: '到期日', value: '2026-12-31' },
    ]);
    expect(res.points).toEqual([]);
    expect(res.allowedActions.script).toBe(false);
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

describe('StaffTasksService.script（主备两版 + shift 切换 + 违禁词 + 分类门槛）', () => {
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
    payload: null as Record<string, unknown> | null,
    staffAccountId: 'acc1',
    beauticianExternalId: null,
    dealerExternalId: 3,
    storeId: null,
    userId: 'u_1' as string | null,
    contactId: null,
  };

  const SALES: StaffIdentity = {
    accountId: 'acc1',
    staffExtId: 11,
    scope: 'STORE',
    dealerId: 3,
    name: '张小丽',
    identities: [],
  };

  function scriptSetup(
    over: {
      aiTexts?: string[];
      aiDegraded?: boolean;
      banned?: string[][];
      row?: Record<string, unknown>;
    } = {},
  ) {
    const row = { ...taskRow, ...(over.row ?? {}) };
    const copilotTask = {
      findFirst: vi.fn(async () => row),
      findMany: vi.fn(async () => []),
      update: vi.fn().mockResolvedValue(row),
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
      skinReport: { findFirst: vi.fn(async () => null) },
      contact: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    };
    const scope: any = { with: vi.fn((_, extra = {}) => ({ surface: 'STAFFAPP', ...extra })) };
    const texts = [...(over.aiTexts ?? ['您好呀', '亲切版您好呀'])];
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

  it('首次调用生成主版+备版：返回 active=main、cached=false，落库 suggestText/suggestAlt/suggestActive', async () => {
    const { service, ai, copilotTask, userProfile } = scriptSetup({
      aiTexts: ['主版话术', '备版话术'],
    });
    const res = await service.script(SALES, 'task_1');
    expect(res).toEqual({
      script: '主版话术',
      alt: '备版话术',
      active: 'main',
      cached: false,
      degraded: false,
    });
    expect(ai.generate).toHaveBeenCalledTimes(2);
    const systemPrompt = ai.generate.mock.calls[0][0].systemPrompt as string;
    expect(systemPrompt).toContain('顾客要点');
    expect(systemPrompt).toContain('王女士');
    expect(systemPrompt).toContain('黄金');
    expect(systemPrompt).toContain('张小丽');
    expect(systemPrompt).not.toContain('phone');
    expect(ai.generate.mock.calls[0][0].userContent).not.toContain('回访王女士');
    expect(ai.generate.mock.calls[1][0].userContent).toContain('alt');
    expect(userProfile.buildMemorySection).toHaveBeenCalledWith('u_1', expect.anything());
    expect(copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestText: '主版话术',
      suggestAlt: '备版话术',
      suggestActive: 'main',
    });
  });

  it('缓存命中（主备都在）不再调模型，按 suggestActive 返回激活版本', async () => {
    const s = scriptSetup({
      row: {
        payload: { suggestText: '缓存话术', suggestAlt: '缓存备版', suggestActive: 'alt' },
      },
    });
    const res = await s.service.script(SALES, 'task_1');
    expect(res).toEqual({
      script: '缓存话术',
      alt: '缓存备版',
      active: 'alt',
      cached: true,
      degraded: false,
    });
    expect(s.ai.generate).not.toHaveBeenCalled();
  });

  it('旧缓存只有 suggestText：主版命中并补生成备版（只调一次模型）', async () => {
    const s = scriptSetup({
      row: { payload: { suggestText: '旧缓存主版' } },
      aiTexts: ['补的备版'],
    });
    const res = await s.service.script(SALES, 'task_1');
    expect(res).toEqual({
      script: '旧缓存主版',
      alt: '补的备版',
      active: 'main',
      cached: true,
      degraded: false,
    });
    expect(s.ai.generate).toHaveBeenCalledTimes(1);
    expect(s.copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestText: '旧缓存主版',
      suggestAlt: '补的备版',
      suggestActive: 'main',
    });
  });

  it('shift=true 且当前主版：直接切到备版（cached=true，不调模型，落库 suggestActive=alt）', async () => {
    const s = scriptSetup({
      row: { payload: { suggestText: '主版话术', suggestAlt: '备版话术', suggestActive: 'main' } },
    });
    const res = await s.service.script(SALES, 'task_1', { shift: true });
    expect(res).toEqual({
      script: '主版话术',
      alt: '备版话术',
      active: 'alt',
      cached: true,
      degraded: false,
    });
    expect(s.ai.generate).not.toHaveBeenCalled();
    expect(s.copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestActive: 'alt',
    });
  });

  it('shift=true 且当前已是备版：重新调模型重生成两版并激活主版（cached=false）', async () => {
    const s = scriptSetup({
      row: { payload: { suggestText: '主版话术', suggestAlt: '备版话术', suggestActive: 'alt' } },
      aiTexts: ['新主版', '新备版'],
    });
    const res = await s.service.script(SALES, 'task_1', { shift: true });
    expect(res).toEqual({
      script: '新主版',
      alt: '新备版',
      active: 'main',
      cached: false,
      degraded: false,
    });
    expect(s.ai.generate).toHaveBeenCalledTimes(2);
    expect(s.copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestText: '新主版',
      suggestAlt: '新备版',
      suggestActive: 'main',
    });
  });

  it('非 CUSTOMER 任务 → 422「该任务无需生成话术」且不调模型', async () => {
    const s = scriptSetup({
      row: { taskType: 'RECEIVE_PENDING', subjectType: 'TRANSFER', userId: null },
    });
    await expect(s.service.script(SALES, 'task_1')).rejects.toThrow(UnprocessableEntityException);
    expect(s.ai.generate).not.toHaveBeenCalled();
  });

  it('违禁词命中 → 重写一次通过（缓存改写后主版文案）', async () => {
    const { service, ai, compliance, copilotTask } = scriptSetup({
      aiTexts: ['特效药般神奇的话术', '温和修护的话术', '亲切备版话术'],
      banned: [['特效药'], [], []],
    });
    const res = await service.script(SALES, 'task_1');
    expect(res.script).toBe('温和修护的话术');
    expect(res.alt).toBe('亲切备版话术');
    expect(ai.generate).toHaveBeenCalledTimes(3);
    expect(
      ai.generate.mock.calls.some((c: any[]) => String(c[0].userContent).includes('bannedWords')),
    ).toBe(true);
    expect(compliance.checkWords).toHaveBeenCalledTimes(3);
    expect(copilotTask.update.mock.calls[0][0].data.payload).toMatchObject({
      suggestText: '温和修护的话术',
      suggestAlt: '亲切备版话术',
    });
  });

  it('重写后仍命中 → 422 且不写缓存', async () => {
    const { service, copilotTask } = scriptSetup({
      aiTexts: ['特效药般神奇', '依旧特效药'],
      banned: [['特效药'], ['特效药']],
    });
    await expect(service.script(SALES, 'task_1')).rejects.toThrow(UnprocessableEntityException);
    expect(copilotTask.update).not.toHaveBeenCalled();
  });

  it('改写轮模型降级 → 退静态模板且写缓存（不判违规）', async () => {
    const { service, ai } = scriptSetup({ aiTexts: ['特效药般神奇'], banned: [['特效药']] });
    ai.generate
      .mockImplementationOnce(async () => ({ text: '特效药般神奇', degraded: false }))
      .mockImplementationOnce(async () => ({ text: '兜底模板', degraded: true }));
    const res = await service.script(SALES, 'task_1');
    expect(res).toMatchObject({ script: '兜底模板', degraded: true });
  });

  it('降级两版均走静态模板：按任务类型分化、不拼标题、主备不同、≤80 字', async () => {
    const { service, ai, copilotTask } = scriptSetup({
      aiDegraded: true,
      row: { title: '回访王女士', taskType: 'AFTERSALE_VISIT' },
    });
    ai.generate.mockImplementation(async (opts: any) => ({
      text: opts.fallbackText,
      degraded: true,
    }));
    const res = await service.script(SALES, 'task_1');
    expect(res.degraded).toBe(true);
    expect(res.script).not.toContain('回访王女士');
    expect(res.script).not.toContain('：'); // 不拼任务标题（旧模板「标题：您好…」）
    expect(res.script).toContain('使用感受');
    expect(res.script).not.toBe(res.alt);
    expect(res.script.length).toBeLessThanOrEqual(80);
    expect(res.alt.length).toBeLessThanOrEqual(80);
    expect(copilotTask.update).toHaveBeenCalled();
  });
});

describe('StaffTasksService.complete（新旧结果状态流转）', () => {
  const baseTask = {
    id: 'task_1',
    title: '任务',
    taskType: 'RECEIVE_PENDING',
    status: 'PENDING',
    sourceType: null,
    sourceId: null,
    subjectType: 'TRANSFER',
    subjectRef: null,
    priority: 0,
    triggerAt: new Date('2026-12-10T02:00:00.000Z'),
    doneAt: null as Date | null,
    outcome: null as string | null,
    actionKey: null,
    actionParams: null,
    payload: null as Record<string, unknown> | null,
    staffAccountId: 'acct_mgr',
    beauticianExternalId: null,
    dealerExternalId: 88,
    storeId: 'store_1',
    userId: null as string | null,
    contactId: null,
  };

  function completeSetup(rowOver: Record<string, unknown> = {}) {
    let row: any = { ...baseTask, ...rowOver };
    const copilotTask = {
      findFirst: vi.fn(async () => row),
      updateMany: vi.fn(async ({ data }: any) => {
        row = { ...row, ...data };
        return { count: 1 };
      }),
      update: vi.fn(async ({ data }: any) => {
        row = { ...row, ...data };
        return row;
      }),
    };
    const prisma: any = {
      copilotTask,
      staffAccount: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      store: { findUnique: vi.fn(async () => null) },
      storeStaff: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      dealer: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      contact: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      user: { findUnique: vi.fn(async () => null) },
      channelBinding: { findFirst: vi.fn(async () => null) },
      order: { findMany: vi.fn(async () => []) },
      skinReport: { findFirst: vi.fn(async () => null) },
    };
    const scope: any = { with: vi.fn((_, extra = {}) => ({ surface: 'STAFFAPP', ...extra })) };
    const memories: any = { listInjectableForUser: vi.fn(async () => []) };
    const service = new StaffTasksService(
      prisma,
      scope,
      {} as any,
      { recordRun: vi.fn() } as any,
      memories,
      { buildMemorySection: vi.fn(async () => undefined) } as any,
      { checkWords: vi.fn(() => ({ ok: true })) } as any,
    );
    return { service, copilotTask, getRow: () => row };
  }

  it('非 CUSTOMER：IN_PROGRESS 记录 outcome 并保持 PENDING、doneAt=null', async () => {
    const { service, copilotTask } = completeSetup();
    const res = await service.complete(staff('STORE'), 'task_1', { outcome: 'IN_PROGRESS' });
    const data = copilotTask.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'PENDING', outcome: 'IN_PROGRESS', doneAt: null });
    expect(res.status).toBe('PENDING');
    expect(res.outcome).toBe('IN_PROGRESS');
    expect(res.doneAt).toBeNull();
  });

  it('非 CUSTOMER：IN_PROGRESS 后可再次登记为 COMPLETED / CANCELLED', async () => {
    const { service, copilotTask } = completeSetup();
    await service.complete(staff('STORE'), 'task_1', { outcome: 'IN_PROGRESS' });
    const done = await service.complete(staff('STORE'), 'task_1', {
      outcome: 'COMPLETED',
      note: '已入库',
    });
    expect(copilotTask.updateMany.mock.calls[1][0].data).toMatchObject({
      status: 'DONE',
      outcome: 'COMPLETED',
    });
    expect(copilotTask.updateMany.mock.calls[1][0].data.doneAt).toBeInstanceOf(Date);
    expect(done.status).toBe('DONE');
    expect((done.payload as any).note).toBe('已入库');

    // 已终态不可再改
    await expect(
      service.complete(staff('STORE'), 'task_1', { outcome: 'CANCELLED' }),
    ).rejects.toThrow(ForbiddenException);

    const s2 = completeSetup();
    const cancelled = await s2.service.complete(staff('STORE'), 'task_1', {
      outcome: 'CANCELLED',
    });
    expect(cancelled.status).toBe('DISMISSED');
    expect(cancelled.outcome).toBe('CANCELLED');
    expect(cancelled.doneAt).not.toBeNull();
  });

  it('非 CUSTOMER 拒绝顾客四值（422）', async () => {
    const { service, copilotTask } = completeSetup();
    await expect(
      service.complete(staff('STORE'), 'task_1', { outcome: 'CONTACTED' }),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(copilotTask.updateMany).not.toHaveBeenCalled();
  });

  it('CUSTOMER 只允许原四值；IN_PROGRESS 422', async () => {
    const { service, copilotTask } = completeSetup({
      taskType: 'NEW_CUSTOMER_VISIT',
      subjectType: 'USER',
      userId: 'u_1',
    });
    await expect(
      service.complete(staff('STORE'), 'task_1', { outcome: 'IN_PROGRESS' }),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(copilotTask.updateMany).not.toHaveBeenCalled();

    const res = await service.complete(staff('STORE'), 'task_1', { outcome: 'CONTACTED' });
    expect(copilotTask.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'DONE',
      outcome: 'CONTACTED',
    });
    expect(res.status).toBe('DONE');
  });
});

describe('任务详情纯函数（rows / points / fallbacks）', () => {
  it('buildTaskRows：RECEIVE_PENDING 固定顺序、trim、跳空', () => {
    expect(
      buildTaskRows('RECEIVE_PENDING', {
        transferNo: ' TR001 ',
        fromDealerName: '总部仓',
        toDealerName: '',
        productCount: 12,
        senderName: '   ',
        expectedConfirmDays: 3,
      }),
    ).toEqual([
      { label: '流转单号', value: 'TR001' },
      { label: '发货方', value: '总部仓' },
      { label: '产品数', value: '12' },
      { label: '期望确认天数', value: '3 天' },
    ]);
  });

  it('buildTaskRows：RECEIPT_ABNORMAL / 退货 / 库存预警 / 业绩到期 / GENERIC', () => {
    expect(
      buildTaskRows('RECEIPT_ABNORMAL', {
        transferNo: 'TR001',
        description: '少扫两件',
        underScannedCount: 2,
        extraCodesCount: 1,
        reporterName: '李四',
        resolvedCount: 1,
        resolvedAll: false,
      }),
    ).toEqual([
      { label: '流转单号', value: 'TR001' },
      { label: '异常描述', value: '少扫两件' },
      { label: '少扫数', value: '2' },
      { label: '多扫数', value: '1' },
      { label: '上报人', value: '李四' },
      { label: '处理进度', value: '1 条 · 待补齐' },
    ]);
    expect(
      buildTaskRows('RETURN_ESCALATION', {
        returnNo: 'RT001',
        productName: '精华液',
        codeValue: 'C123',
        soldDealerName: '拱墅店',
        operatorName: '王五',
        qualityIssue: true,
      }),
    ).toEqual([
      { label: '退货单号', value: 'RT001' },
      { label: '产品', value: '精华液' },
      { label: '码', value: 'C123' },
      { label: '销售方', value: '拱墅店' },
      { label: '操作人', value: '王五' },
      { label: '质量问题', value: '是' },
    ]);
    expect(
      buildTaskRows('STOCK_MIXED_CHECK', {
        productName: '冻干粉',
        warningKind: 'MIXED_SELL',
        dealerName: '银泰店',
        detail: '跨区扫码',
      }),
    ).toEqual([
      { label: '产品', value: '冻干粉' },
      { label: '预警类型', value: '窜货' },
      { label: '经销商', value: '银泰店' },
      { label: '说明', value: '跨区扫码' },
    ]);
    expect(
      buildTaskRows('PERFORMANCE_DEADLINE', {
        productName: '冻干粉',
        codeValue: 'CODE-9',
        expiryDate: '2026-12-31',
      }),
    ).toEqual([
      { label: '商品', value: '冻干粉' },
      { label: '登记码', value: 'CODE-9' },
      { label: '到期日', value: '2026-12-31' },
    ]);
    expect(buildTaskRows('STAFF_FOLLOW_UP', { note: '跟进新客' })).toEqual([
      { label: '说明', value: '跟进新客' },
    ]);
    expect(buildTaskRows('STAFF_FOLLOW_UP', {})).toEqual([]);
  });

  it('buildCustomerPoints：优先级 禁忌 > 其他记忆(总≤3) > 测肤 > 订单 > 绑定 > 会员，截断 5 条', () => {
    const points = buildCustomerPoints({
      memories: [
        { type: 'TABOO', subject: '过敏史', content: '对酒精过敏' },
        { type: 'PREFERENCE', subject: '偏好', content: '喜欢清爽质地' },
        { type: 'HISTORY', subject: '历史', content: '去年做过光子嫩肤' },
        { type: 'CYCLE', subject: '周期', content: '每月来一次' },
      ],
      skinReport: { skinType: '混合肌', concerns: ['T区出油', '敏感'], summary: '注意补水' },
      orders: [{ status: 'COMPLETED', itemSummary: '精华液 ×1' }],
      binding: { storeName: '拱墅店', staffName: '张小丽' },
      levelName: '黄金',
      pointsBalance: 320,
    });
    expect(points).toEqual([
      '过敏史：对酒精过敏',
      '偏好：喜欢清爽质地',
      '历史：去年做过光子嫩肤',
      '测肤：混合肌，关注 T区出油、敏感，注意补水',
      '近期购买：精华液 ×1（已完成）',
    ]);
  });

  it('buildCustomerPoints：少量记忆时绑定/会员补位；wx_ 占位与完整手机号被清洗/掩码', () => {
    const points = buildCustomerPoints({
      memories: [
        {
          type: 'CONTEXT',
          subject: '备注',
          content: 'wx_oiyFf7AZrua9LDwNNpkK6 content 13812345678',
        },
      ],
      skinReport: null,
      orders: [],
      binding: { storeName: '拱墅店', staffName: null },
      levelName: '黄金',
      pointsBalance: 320,
    });
    expect(points).toEqual([
      '备注：顾客 content 138****5678',
      '绑定：门店 拱墅店',
      '会员：黄金，积分 320',
    ]);
    expect(points.join('\n')).not.toContain('wx_');
    expect(points.join('\n')).not.toContain('13812345678');
  });

  it('buildScriptFallbacks：按类型分化、不拼标题、主备不同、不超 80 字', () => {
    const ctx = { customerName: '王女士', staffName: '张小丽', storeName: '拱墅店' };
    const types = [
      'RECEPTION_PREP',
      'AFTERSALE_VISIT',
      'NEW_CUSTOMER_VISIT',
      'REPURCHASE_REMIND',
      'PERFORMANCE_VISIT',
      'SKIN_TEST_VISIT',
      'SHIPMENT_FOLLOWUP',
      'RETURN_VISIT',
      'STAFF_FOLLOW_UP',
    ];
    const seen = new Set<string>();
    for (const t of types) {
      const { main, alt } = buildScriptFallbacks(t, ctx);
      expect(main).not.toBe(alt);
      expect(main.length).toBeLessThanOrEqual(80);
      expect(alt.length).toBeLessThanOrEqual(80);
      expect(main).toContain('王女士');
      expect(main).not.toContain('：');
      seen.add(main);
    }
    expect(seen.size).toBeGreaterThanOrEqual(8);
    // 接待准备欢迎到店/券码；售后回访问使用感受/不适；测肤回访提报告
    expect(buildScriptFallbacks('RECEPTION_PREP', ctx).main).toContain('券码');
    expect(buildScriptFallbacks('AFTERSALE_VISIT', ctx).main).toContain('不适');
    expect(buildScriptFallbacks('SKIN_TEST_VISIT', ctx).main).toContain('测肤报告');
    expect(buildScriptFallbacks('SHIPMENT_FOLLOWUP', ctx).main).toContain('物流');
  });
});
