import { describe, expect, it, vi } from 'vitest';
import { CopilotTaskService } from './copilot-task.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 构造带 mock 依赖的 CopilotTaskService。
 * configService.get 可注入偏移天数配置（undefined = 未配置走默认 35）。
 * contact.findUnique 可注入归属销售（null = 客户不存在 / ownerEmployeeId 缺省 = 无主）。
 */
function createTaskService(opts?: {
  offsetConfig?: string;
  createImpl?: (args: any) => Promise<any>;
  contact?: { id: string; ownerEmployeeId: string | null } | null;
}) {
  const copilotTask = {
    create: vi.fn(opts?.createImpl ?? (async (args: any) => ({ id: 't-new', ...args.data }))),
    findFirst: vi.fn(async () => ({ id: 't-existing' })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const contact = {
    findUnique: vi.fn(async () =>
      opts?.contact === undefined ? { id: 'c1', ownerEmployeeId: null } : opts.contact,
    ),
  };
  const prisma: any = { copilotTask, contact };
  const configService = {
    get: vi.fn((key: string) =>
      key === 'TASK_REPURCHASE_OFFSET_DAYS' ? opts?.offsetConfig : undefined,
    ),
  };
  const service = new CopilotTaskService(
    prisma,
    configService as any,
    { deriveAdvisorAction: async () => null } as any,
  );
  return { service, copilotTask, prisma, contact };
}

const ORDER = {
  id: 'o1',
  contactId: 'c1',
  orderNo: 'WS20260924AAAAAA',
  source: 'MINIAPP',
  totalAmountFen: 29900,
  productName: '修护精华',
};

describe('CopilotTaskService.createRepurchaseForOrder', () => {
  it('按默认 35 天偏移生成任务，sourceType=ORDER + payload 带订单上下文', async () => {
    const { service, copilotTask } = createTaskService();

    await service.createRepurchaseForOrder(ORDER);

    expect(copilotTask.create).toHaveBeenCalledTimes(1);
    const args = copilotTask.create.mock.calls[0][0];
    expect(args.data.contactId).toBe('c1');
    expect(args.data.taskType).toBe('REPURCHASE');
    expect(args.data.sourceType).toBe('ORDER');
    expect(args.data.sourceId).toBe('o1');
    expect(args.data.payload).toMatchObject({
      orderNo: 'WS20260924AAAAAA',
      productName: '修护精华',
    });
    // 触发时间 ≈ 35 天后（允许 2s 时钟误差）
    const delta = new Date(args.data.triggerAt).getTime() - Date.now();
    expect(delta).toBeGreaterThan(35 * DAY_MS - 2000);
    expect(delta).toBeLessThan(36 * DAY_MS);
  });

  it('配置偏移天数优先生效（如 7 天）', async () => {
    const { service, copilotTask } = createTaskService({ offsetConfig: '7' });

    await service.createRepurchaseForOrder(ORDER);

    const args = copilotTask.create.mock.calls[0][0];
    const delta = new Date(args.data.triggerAt).getTime() - Date.now();
    expect(delta).toBeGreaterThan(7 * DAY_MS - 2000);
    expect(delta).toBeLessThan(8 * DAY_MS);
  });

  it('配置为 0 时关闭任务生成（规则：Lifecycle_Days > 0）', async () => {
    const { service, copilotTask } = createTaskService({ offsetConfig: '0' });

    await service.createRepurchaseForOrder(ORDER);

    expect(copilotTask.create).not.toHaveBeenCalled();
  });

  it('无 contactId 的小程序自主单跳过（无企微跟进对象）', async () => {
    const { service, copilotTask } = createTaskService();

    await service.createRepurchaseForOrder({ ...ORDER, contactId: null });

    expect(copilotTask.create).not.toHaveBeenCalled();
  });

  it('重复调用幂等：唯一约束冲突（P2002）静默跳过并回返已存在任务', async () => {
    const { service, copilotTask } = createTaskService({
      createImpl: async () => {
        const err: any = new Error('Unique constraint failed');
        err.code = 'P2002';
        throw err;
      },
    });

    await expect(service.createRepurchaseForOrder(ORDER)).resolves.toBeUndefined();
    expect(copilotTask.create).toHaveBeenCalledTimes(1);
    expect(copilotTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { taskType: 'REPURCHASE', sourceType: 'ORDER', sourceId: 'o1' },
      }),
    );
  });

  it('其他创建失败不抛出（不阻断发货主流程），仅记日志', async () => {
    const { service } = createTaskService({
      createImpl: async () => {
        throw new Error('db down');
      },
    });

    await expect(service.createRepurchaseForOrder(ORDER)).resolves.toBeUndefined();
  });
});

describe('CopilotTaskService.createTask（通用入口）', () => {
  it('解析 Contact 归属销售派单（assigneeId = ownerEmployeeId）', async () => {
    const { service, copilotTask } = createTaskService({
      contact: { id: 'c1', ownerEmployeeId: 'emp-1' },
    });

    const r = await service.createTask({
      contactId: 'c1',
      taskType: 'FOLLOW_UP',
      sourceType: 'ADMIN_MANUAL',
      sourceId: null,
      title: '回访客户',
      payload: { note: '问问使用情况' },
    });

    expect(r.id).toBe('t-new');
    const args = copilotTask.create.mock.calls[0][0];
    expect(args.data.assigneeId).toBe('emp-1');
    expect(args.data.taskType).toBe('FOLLOW_UP');
    expect(args.data.title).toBe('回访客户');
  });

  it('无主客户生成无主任务（assigneeId NULL，侧边栏全员可见兜底）', async () => {
    const { service, copilotTask } = createTaskService();

    await service.createTask({ contactId: 'c1', taskType: 'FOLLOW_UP', title: 'x' });

    expect(copilotTask.create.mock.calls[0][0].data.assigneeId).toBeNull();
  });

  it('contact 不存在抛 NotFound（admin 手建需要 UI 反馈）', async () => {
    const { service } = createTaskService({ contact: null });

    await expect(
      service.createTask({ contactId: 'ghost', taskType: 'FOLLOW_UP', title: 'x' }),
    ).rejects.toThrow('客户档案不存在');
  });

  it('triggerAt 缺省 = 立即到期', async () => {
    const { service, copilotTask } = createTaskService();

    await service.createTask({ contactId: 'c1', taskType: 'FOLLOW_UP', title: 'x' });

    const triggerAt = new Date(copilotTask.create.mock.calls[0][0].data.triggerAt);
    expect(Math.abs(Date.now() - triggerAt.getTime())).toBeLessThan(2000);
  });
});

describe('CopilotTaskService.listDueForContact（可见性）', () => {
  it('有身份销售：可见无主任务 + 派给自己的任务', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.findMany = vi.fn(async () => []);

    await service.listDueForContact('c1', { assigneeId: 'emp-1' });

    expect(prisma.copilotTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          contactId: 'c1',
          status: 'PENDING',
          OR: [{ assigneeId: null }, { assigneeId: 'emp-1' }],
        }),
      }),
    );
  });

  it('无身份成员（非 Employee 白名单）：仅无主任务', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.findMany = vi.fn(async () => []);

    await service.listDueForContact('c1', { assigneeId: null });

    expect(prisma.copilotTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ contactId: 'c1', assigneeId: null }),
      }),
    );
  });
});

describe('CopilotTaskService.complete', () => {
  it('sent → DONE 并回填 handledBy 与完成时间（不动派单归属）', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 1 }));

    const r = await service.complete('t1', 'sent', 'memberA');

    expect(r.status).toBe('DONE');
    expect(prisma.copilotTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 't1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'DONE', handledBy: 'memberA' }),
      }),
    );
  });

  it('dismissed → DISMISSED', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 1 }));

    const r = await service.complete('t1', 'dismissed', 'memberA');

    expect(r.status).toBe('DISMISSED');
  });

  it('任务不存在或已处理（count=0）报错', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 0 }));

    await expect(service.complete('t1', 'sent', 'memberA')).rejects.toThrow('任务不存在或已处理');
  });
});

describe('CopilotTaskService.expireStaleTasks', () => {
  it('仅降级触发超过 30 天的 PENDING 任务', async () => {
    const { service, prisma } = createTaskService();

    await service.expireStaleTasks();

    const args = prisma.copilotTask.updateMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ status: 'PENDING' });
    expect(new Date(args.where.triggerAt.lt).getTime()).toBeLessThan(Date.now() - 29 * DAY_MS);
    expect(args.data.status).toBe('EXPIRED');
  });
});
