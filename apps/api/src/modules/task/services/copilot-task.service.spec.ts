import { describe, expect, it, vi } from 'vitest';
import { CopilotTaskService } from './copilot-task.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 构造带 mock 依赖的 CopilotTaskService。
 * configService.get 可注入偏移天数配置（undefined = 未配置走默认 35）。
 */
function createTaskService(opts?: {
  offsetConfig?: string;
  createImpl?: (args: any) => Promise<any>;
}) {
  const copilotTask = {
    create: vi.fn(opts?.createImpl ?? (async () => ({}))),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const prisma: any = { copilotTask };
  const configService = {
    get: vi.fn((key: string) =>
      key === 'TASK_REPURCHASE_OFFSET_DAYS' ? opts?.offsetConfig : undefined,
    ),
  };
  const service = new CopilotTaskService(prisma, configService as any);
  return { service, copilotTask, prisma };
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
  it('按默认 35 天偏移生成任务，payload 带订单上下文', async () => {
    const { service, copilotTask } = createTaskService();

    await service.createRepurchaseForOrder(ORDER);

    expect(copilotTask.create).toHaveBeenCalledTimes(1);
    const args = copilotTask.create.mock.calls[0][0];
    expect(args.data.contactId).toBe('c1');
    expect(args.data.taskType).toBe('REPURCHASE');
    expect(args.data.sourceOrderId).toBe('o1');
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

  it('重复调用幂等：唯一约束冲突（P2002）静默跳过', async () => {
    const { service, copilotTask } = createTaskService({
      createImpl: async () => {
        const err: any = new Error('Unique constraint failed');
        err.code = 'P2002';
        throw err;
      },
    });

    await expect(service.createRepurchaseForOrder(ORDER)).resolves.toBeUndefined();
    expect(copilotTask.create).toHaveBeenCalledTimes(1);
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

describe('CopilotTaskService.complete', () => {
  it('sent → DONE 并回填处理人与完成时间', async () => {
    const { service, prisma } = createTaskService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 1 }));

    const r = await service.complete('t1', 'sent', 'memberA');

    expect(r.status).toBe('DONE');
    expect(prisma.copilotTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 't1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'DONE', assigneeId: 'memberA' }),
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
