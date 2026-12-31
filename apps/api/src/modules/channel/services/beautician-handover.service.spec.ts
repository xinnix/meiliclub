import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BeauticianHandoverService,
  HANDOVER_BOUND_SOURCE,
  HANDOVER_ERRORS,
} from './beautician-handover.service';

const leavingStaff = {
  id: 'st_leave',
  externalId: 1001,
  name: '离职美容师',
  storeId: 'store_a',
  employeeId: 'emp_leave',
  isActive: true,
};

const targetStaff = {
  id: 'st_target',
  externalId: 1002,
  name: '接手美容师',
  storeId: 'store_a',
  employeeId: 'emp_target',
  isActive: true,
  store: { id: 'store_a', dealer: { externalId: 77 } },
};

const targetStaffCrossStore = {
  ...targetStaff,
  storeId: 'store_b',
  store: { id: 'store_b', dealer: { externalId: 88 } },
};

const leavingEmp = {
  id: 'emp_leave',
  name: '离职成员',
  wecomUserid: 'wx_leave',
  personExtId: 501,
  phone: '13800000001',
  isActive: true,
};

const targetEmp = { id: 'emp_target', name: '接手成员', isActive: true };

function createCtx(
  overrides: {
    staffs?: Record<string, any>;
    employees?: Record<string, any>;
    bindings?: Array<{ id: string; userId: string; storeId: string | null }>;
    updateCount?: number;
    activeStaffs?: any[];
    inactiveStaffs?: any[];
    activeEmployees?: any[];
    inactiveEmployees?: any[];
  } = {},
) {
  const staffs = {
    st_leave: leavingStaff,
    st_target: targetStaff,
    ...(overrides.staffs ?? {}),
  };
  const employees = {
    emp_leave: leavingEmp,
    emp_target: targetEmp,
    ...(overrides.employees ?? {}),
  };
  const bindings = overrides.bindings ?? [
    { id: 'b1', userId: 'u1', storeId: 'store_a' },
    { id: 'b2', userId: 'u2', storeId: null },
  ];
  const count = overrides.updateCount ?? 2;

  const prisma: any = {
    storeStaff: {
      findUnique: vi.fn(async ({ where }: any) => staffs[where.id] ?? null),
      findMany: vi.fn(async ({ where }: any) => {
        if (where?.isActive === true) return overrides.activeStaffs ?? [];
        if (where?.isActive === false) return overrides.inactiveStaffs ?? [];
        if (where?.employeeId) {
          return where.employeeId === 'emp_leave'
            ? [{ externalId: 1001 }, { externalId: 1009 }]
            : [{ externalId: 1002 }];
        }
        return [];
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    employee: {
      findUnique: vi.fn(async ({ where }: any) => employees[where.id] ?? null),
      findMany: vi.fn(async ({ where }: any) => {
        if (where?.isActive === true) return overrides.activeEmployees ?? [];
        if (where?.isActive === false) return overrides.inactiveEmployees ?? [];
        return [];
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    staffAccount: {
      findMany: vi.fn(async ({ where }: any) => {
        // 离职身份匹配 / 接手身份匹配：用 staffExtId in 值区分
        const inIds = where?.OR?.find((o: any) => o.staffExtId?.in)?.staffExtId?.in ?? [];
        if (inIds.includes(1001)) return [{ id: 'sa_leave' }];
        if (inIds.includes(1002)) return [{ id: 'sa_target', isActive: true }];
        return [];
      }),
    },
    channelBinding: {
      count: vi.fn(async ({ where }: any) => (where.staffWecomAddedAt ? 1 : bindings.length)),
      findMany: vi.fn(async () => bindings),
      updateMany: vi.fn(async () => ({ count: overrides.updateCount ?? bindings.length })),
    },
    contact: {
      count: vi.fn(async () => 3),
      findMany: vi.fn(async () => [
        { id: 'c1', userId: 'u1', nickname: '客户一', phone: '13900000001' },
      ]),
      updateMany: vi.fn(async () => ({ count: count })),
    },
    advisorAssignment: {
      count: vi.fn(async () => 2),
      findMany: vi.fn(async () => [
        { id: 'a1', subjectType: 'USER', subjectId: 'u1' },
        { id: 'a2', subjectType: 'ANON', subjectId: 'anon1' },
      ]),
      updateMany: vi.fn(async () => ({ count: count })),
      create: vi.fn(async (args: any) => ({ id: 'a_new', ...args.data })),
    },
    copilotTask: {
      count: vi.fn(async () => 4),
      findMany: vi.fn(async () => [
        {
          id: 't1',
          title: '回访',
          status: 'PENDING',
          surface: 'STAFFAPP',
          contactId: null,
          userId: 'u1',
          staffAccountId: 'sa_leave',
          beauticianExternalId: 1001,
          assigneeId: 'emp_leave',
        },
      ]),
      updateMany: vi.fn(async () => ({ count: count })),
    },
    profitSharingLedger: {
      aggregate: vi.fn(async () => ({
        _count: { _all: 2 },
        _sum: { beauticianAmountFen: 5000 },
      })),
    },
    staffPointsAccount: {
      aggregate: vi.fn(async () => ({ _count: { _all: 1 }, _sum: { balance: 320 } })),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const events = { emit: vi.fn(async () => ({})) };
  const service = new BeauticianHandoverService(prisma, events as any);
  return { service, prisma, events };
}

describe('BeauticianHandoverService.preview', () => {
  it('返回影响面计数、样例与未结分账/积分展示（只读）', async () => {
    const { service, prisma } = createCtx();
    const result = await service.preview({
      storeStaffId: 'st_leave',
      employeeId: 'emp_leave',
      targetStoreStaffId: 'st_target',
      targetEmployeeId: 'emp_target',
      migrators: {
        channelBinding: true,
        contactOwner: true,
        advisorAssignment: true,
        copilotTasks: true,
      },
    });

    expect(result.channelBindings).toMatchObject({
      total: 2,
      wecomAdded: 1,
      pendingWecom: 1,
      action: 'REASSIGN',
    });
    expect(result.contacts).toMatchObject({ total: 3, action: 'REASSIGN' });
    expect(result.advisorAssignments).toMatchObject({ total: 2, action: 'REASSIGN' });
    expect(result.copilotTasks).toMatchObject({ total: 4, action: 'REASSIGN' });
    expect(result.profitSharing).toMatchObject({
      unsettledCount: 2,
      unsettledAmountFen: 5000,
    });
    expect(result.staffPoints).toEqual({ accountCount: 1, balance: 320 });
    expect(result.crossStoreRequired).toBe(false);
    // 预览不写库、不发事件
    expect(prisma.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(prisma.contact.updateMany).not.toHaveBeenCalled();
    expect(prisma.advisorAssignment.updateMany).not.toHaveBeenCalled();
    expect(prisma.copilotTask.updateMany).not.toHaveBeenCalled();
    expect(prisma.employee.updateMany).not.toHaveBeenCalled();
  });

  it('无接手人：预览标注清空美容师槽位 / 退回公共池 / 归属置空选项', async () => {
    const { service } = createCtx();
    const result = await service.preview({
      storeStaffId: 'st_leave',
      employeeId: 'emp_leave',
      migrators: { clearContactOwner: true },
    });
    expect(result.channelBindings?.action).toBe('CLEAR_STAFF_SLOT');
    expect(result.contacts?.action).toBe('CLEAR');
    expect(result.advisorAssignments?.action).toBe('REVOKE');
    expect(result.copilotTasks?.action).toBe('RETURN_TO_POOL');
    expect(result.warnings.join('|')).toContain('美容师槽位将被清空');
  });
});

describe('BeauticianHandoverService.execute', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('同店指定接手人：迁移绑定（清 staffWecomAddedAt）、改派归属/顾问/待办、停用并写审计', async () => {
    const result = await ctx.service.execute(
      {
        storeStaffId: 'st_leave',
        employeeId: 'emp_leave',
        targetStoreStaffId: 'st_target',
        targetEmployeeId: 'emp_target',
        confirm: true,
      },
      'admin_1',
    );

    expect(result.ok).toBe(true);

    // 绑定原地改 storeStaffId + staffWecomAddedAt 置 null；同店/空门店保持原 storeId 分组对齐
    expect(ctx.prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['b2'] }, status: 'ACTIVE', storeStaffId: 'st_leave' },
      data: {
        storeStaffId: 'st_target',
        staffWecomAddedAt: null,
        storeId: 'store_a',
        dealerExternalId: 77,
      },
    });
    expect(ctx.prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['b1'] }, status: 'ACTIVE', storeStaffId: 'st_leave' },
      data: { storeStaffId: 'st_target', staffWecomAddedAt: null },
    });

    // 事件：带 previousStoreStaffId 与 ADMIN_HANDOVER 标记
    const boundEvents = ctx.events.emit.mock.calls
      .map((c: any) => c[0])
      .filter((e: any) => e.type === 'channel.beautician_bound');
    expect(boundEvents).toHaveLength(2);
    expect(boundEvents[0]).toMatchObject({
      source: 'system',
      payload: {
        storeStaffId: 'st_target',
        employeeId: 'emp_target',
        source: HANDOVER_BOUND_SOURCE,
        previousStoreStaffId: 'st_leave',
      },
    });

    // 客户归属改派
    expect(ctx.prisma.contact.updateMany).toHaveBeenCalledWith({
      where: { ownerEmployeeId: 'emp_leave' },
      data: { ownerEmployeeId: 'emp_target' },
    });

    // 顾问分配单：先 revoke 再为接手人新建 ACTIVE（source=ADMIN, reason=REASSIGN）
    expect(ctx.prisma.advisorAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a1', 'a2'] }, status: 'ACTIVE' },
      data: expect.objectContaining({ status: 'REVOKED', endedReason: 'ADVISOR_INACTIVE' }),
    });
    expect(ctx.prisma.advisorAssignment.create).toHaveBeenCalledTimes(2);
    expect(ctx.prisma.advisorAssignment.create.mock.calls[0][0]).toEqual({
      data: {
        subjectType: 'USER',
        subjectId: 'u1',
        employeeId: 'emp_target',
        status: 'ACTIVE',
        source: 'ADMIN',
        reason: 'REASSIGN',
      },
    });

    // 待办改派三域
    expect(ctx.prisma.copilotTask.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: {
        staffAccountId: 'sa_target',
        beauticianExternalId: 1002,
        assigneeId: 'emp_target',
      },
    });

    // 停用
    expect(ctx.prisma.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st_leave', isActive: true },
      data: { isActive: false },
    });
    expect(ctx.prisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp_leave', isActive: true },
      data: { isActive: false },
    });

    // 分账/积分：迁移步骤不查询也不写入（仅预览展示）
    expect(ctx.prisma.profitSharingLedger.aggregate).not.toHaveBeenCalled();
    expect(ctx.prisma.staffPointsAccount.aggregate).not.toHaveBeenCalled();

    // 审计事件
    const audit = ctx.events.emit.mock.calls
      .map((c: any) => c[0])
      .find((e: any) => e.type === 'channel.beautician_handover');
    expect(audit.payload).toMatchObject({
      adminId: 'admin_1',
      storeStaffId: 'st_leave',
      employeeId: 'emp_leave',
      targetStoreStaffId: 'st_target',
      targetEmployeeId: 'emp_target',
      failedCount: 0,
    });
    expect(result.summary).toMatchObject({
      channelBindingsMigrated: 2,
      contactsReassigned: 2,
      advisorAssignmentsRevoked: 2,
      advisorAssignmentsCreated: 2,
      copilotTasksMigrated: 2,
      storeStaffDeactivated: true,
      employeeDeactivated: true,
      failedCount: 0,
    });
  });

  it('无接手人：清空美容师槽位保留门店、不发 beautician_bound；未开 clearContactOwner 不改归属；待办退回公共池', async () => {
    const result = await ctx.service.execute(
      { storeStaffId: 'st_leave', employeeId: 'emp_leave', confirm: true },
      'admin_1',
    );
    expect(result.ok).toBe(true);

    expect(ctx.prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE', storeStaffId: 'st_leave' },
      data: { storeStaffId: null, staffWecomAddedAt: null },
    });
    expect(
      ctx.events.emit.mock.calls
        .map((c: any) => c[0])
        .filter((e: any) => e.type === 'channel.beautician_bound'),
    ).toHaveLength(0);

    // clearContactOwner 未开启 → 不改 Contact.ownerEmployeeId
    expect(ctx.prisma.contact.updateMany).not.toHaveBeenCalled();
    // 无接手 Employee：只收回分配单，不新建
    expect(ctx.prisma.advisorAssignment.create).not.toHaveBeenCalled();
    // 待办退回公共池（清空指派字段，保留 storeId）
    expect(ctx.prisma.copilotTask.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: { staffAccountId: null, beauticianExternalId: null, assigneeId: null },
    });
  });

  it('无接手 Employee + clearContactOwner：归属置空；仍停用两身份', async () => {
    const result = await ctx.service.execute(
      {
        storeStaffId: 'st_leave',
        employeeId: 'emp_leave',
        migrators: { clearContactOwner: true, channelBinding: false },
        confirm: true,
      },
      'admin_1',
    );
    expect(result.ok).toBe(true);
    expect(ctx.prisma.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(ctx.prisma.contact.updateMany).toHaveBeenCalledWith({
      where: { ownerEmployeeId: 'emp_leave' },
      data: { ownerEmployeeId: null },
    });
    expect(ctx.prisma.storeStaff.updateMany).toHaveBeenCalled();
    expect(ctx.prisma.employee.updateMany).toHaveBeenCalled();
  });

  it('跨店接手未显式确认 → 抛 CROSS_STORE_CONFIRM_REQUIRED', async () => {
    const crossCtx = createCtx({
      staffs: { st_target: targetStaffCrossStore },
      bindings: [{ id: 'b1', userId: 'u1', storeId: 'store_a' }],
    });
    await expect(
      crossCtx.service.execute(
        {
          storeStaffId: 'st_leave',
          targetStoreStaffId: 'st_target',
          confirm: true,
        },
        'admin_1',
      ),
    ).rejects.toMatchObject({
      errorCode: HANDOVER_ERRORS.CROSS_STORE_CONFIRM_REQUIRED,
    });
  });

  it('跨店显式确认：绑定门店槽位与经销商快照对齐接手人门店', async () => {
    const crossCtx = createCtx({
      staffs: { st_target: targetStaffCrossStore },
      bindings: [{ id: 'b1', userId: 'u1', storeId: 'store_a' }],
    });
    const result = await crossCtx.service.execute(
      {
        storeStaffId: 'st_leave',
        targetStoreStaffId: 'st_target',
        allowCrossStore: true,
        confirm: true,
      },
      'admin_1',
    );
    expect(result.ok).toBe(true);
    expect(crossCtx.prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['b1'] }, status: 'ACTIVE', storeStaffId: 'st_leave' },
      data: {
        storeStaffId: 'st_target',
        staffWecomAddedAt: null,
        storeId: 'store_b',
        dealerExternalId: 88,
      },
    });
  });

  it('幂等重跑：第二次 updateMany 命中 0，各步计数为 0', async () => {
    const second = createCtx({ updateCount: 0 });
    second.prisma.channelBinding.findMany = vi.fn(async () => []);
    second.prisma.advisorAssignment.findMany = vi.fn(async () => []);
    const result = await second.service.execute(
      {
        storeStaffId: 'st_leave',
        employeeId: 'emp_leave',
        targetStoreStaffId: 'st_target',
        targetEmployeeId: 'emp_target',
        confirm: true,
      },
      'admin_1',
    );
    expect(result.ok).toBe(true);
    expect(result.summary).toMatchObject({
      channelBindingsMigrated: 0,
      contactsReassigned: 0,
      advisorAssignmentsRevoked: 0,
      advisorAssignmentsCreated: 0,
      copilotTasksMigrated: 0,
      failedCount: 0,
    });
  });

  it('单步失败不中断其他步骤：失败步骤 ok=false、failedCount 计入并可重试', async () => {
    const failing = createCtx();
    failing.prisma.contact.updateMany = vi.fn(async () => {
      throw new Error('boom');
    });
    const result = await failing.service.execute(
      {
        storeStaffId: 'st_leave',
        employeeId: 'emp_leave',
        targetEmployeeId: 'emp_target',
        confirm: true,
      },
      'admin_1',
    );
    expect(result.ok).toBe(false);
    expect(result.summary.failedCount).toBe(1);
    const failed = result.steps.find((s) => !s.ok);
    expect(failed?.step).toBe('contacts');
    // 其他步骤仍执行并成功
    expect(result.steps.find((s) => s.step === 'advisorAssignments')?.ok).toBe(true);
    expect(result.steps.find((s) => s.step === 'deactivate')?.ok).toBe(true);
  });

  it('接手人不能是离职者本人', async () => {
    await expect(
      ctx.service.execute(
        { storeStaffId: 'st_leave', targetStoreStaffId: 'st_leave', confirm: true },
        'admin_1',
      ),
    ).rejects.toMatchObject({ errorCode: HANDOVER_ERRORS.TARGET_SAME_AS_LEAVING });
  });
});

describe('BeauticianHandoverService.options（待交接标记）', () => {
  const activeStaffRow = {
    id: 'st_active',
    externalId: 1002,
    name: '在职美容师',
    phone: null,
    storeId: 'store_a',
    employeeId: null,
    store: { id: 'store_a', name: '滨江店' },
    employee: null,
  };
  const activeEmpRow = {
    id: 'emp_active',
    name: '在职成员',
    wecomUserid: 'wx_active',
    phone: null,
    title: null,
  };
  const inactiveStaffWithWork = {
    id: 'st_off_work',
    externalId: 2001,
    name: '已停用有待交接',
    phone: null,
    storeId: 'store_a',
    employeeId: null,
    store: { id: 'store_a', name: '滨江店' },
    employee: null,
  };
  const inactiveStaffClean = {
    ...inactiveStaffWithWork,
    id: 'st_off_clean',
    externalId: 2002,
    name: '已停用无遗留',
  };
  const inactiveEmpWithWork = {
    id: 'emp_off_work',
    name: '已停用成员',
    wecomUserid: 'wx_off_work',
    phone: null,
    title: null,
  };
  const inactiveEmpClean = {
    ...inactiveEmpWithWork,
    id: 'emp_off_clean',
    name: '已停用无遗留成员',
    wecomUserid: 'wx_off_clean',
  };

  function optionsCtx() {
    const ctx = createCtx({
      activeStaffs: [activeStaffRow],
      inactiveStaffs: [inactiveStaffWithWork, inactiveStaffClean],
      activeEmployees: [activeEmpRow],
      inactiveEmployees: [inactiveEmpWithWork, inactiveEmpClean],
    });
    // 按对象 id 控制遗留数量
    ctx.prisma.channelBinding.count = vi.fn(async ({ where }: any) =>
      where?.storeStaffId === 'st_off_work' ? 2 : 0,
    );
    ctx.prisma.copilotTask.count = vi.fn(async ({ where }: any) => {
      if (where?.assigneeId === 'emp_off_work') return 1;
      return 0;
    });
    ctx.prisma.contact.count = vi.fn(async ({ where }: any) =>
      where?.ownerEmployeeId === 'emp_off_work' ? 2 : 0,
    );
    ctx.prisma.advisorAssignment.count = vi.fn(async ({ where }: any) =>
      where?.employeeId === 'emp_off_work' ? 1 : 0,
    );
    return ctx;
  }

  it('在职身份照常返回并标记 isActive=true / pendingHandover=false', async () => {
    const { service } = optionsCtx();
    const res = await service.options();
    const activeStaff = res.storeStaffs.find((s) => s.id === 'st_active');
    expect(activeStaff).toMatchObject({ isActive: true, pendingHandover: false });
    const activeEmp = res.employees.find((e) => e.id === 'emp_active');
    expect(activeEmp).toMatchObject({ isActive: true, pendingHandover: false });
  });

  it('已停用且有 ACTIVE 绑定 / PENDING 待办的 StoreStaff 标记待交接并带计数；无遗留者不返回', async () => {
    const { service, prisma } = optionsCtx();
    const res = await service.options();
    const pending = res.storeStaffs.find((s) => s.id === 'st_off_work');
    expect(pending).toMatchObject({
      isActive: false,
      pendingHandover: true,
      pendingHandoverCounts: { activeBindings: 2, pendingTasks: 0 },
    });
    expect(prisma.copilotTask.count).toHaveBeenCalledWith({
      where: { status: 'PENDING', beauticianExternalId: 2001 },
    });
    expect(res.storeStaffs.some((s) => s.id === 'st_off_clean')).toBe(false);
  });

  it('已停用且有归属客户 / ACTIVE 顾问分配单 / PENDING 任务的 Employee 标记待交接；无遗留者不返回', async () => {
    const { service, prisma } = optionsCtx();
    const res = await service.options();
    const pending = res.employees.find((e) => e.id === 'emp_off_work');
    expect(pending).toMatchObject({
      isActive: false,
      pendingHandover: true,
      pendingHandoverCounts: { ownedContacts: 2, activeAssignments: 1, pendingTasks: 1 },
    });
    expect(prisma.copilotTask.count).toHaveBeenCalledWith({
      where: { status: 'PENDING', assigneeId: 'emp_off_work' },
    });
    expect(res.employees.some((e) => e.id === 'emp_off_clean')).toBe(false);
  });

  it('已停用但仅有 PENDING 待办的 StoreStaff 也标记待交接', async () => {
    const ctx = optionsCtx();
    ctx.prisma.channelBinding.count = vi.fn(async () => 0);
    ctx.prisma.copilotTask.count = vi.fn(async ({ where }: any) =>
      where?.beauticianExternalId === 2001 ? 3 : 0,
    );
    const res = await ctx.service.options();
    expect(res.storeStaffs.find((s) => s.id === 'st_off_work')).toMatchObject({
      pendingHandover: true,
      pendingHandoverCounts: { activeBindings: 0, pendingTasks: 3 },
    });
  });
});
