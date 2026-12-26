import { describe, expect, it, vi } from 'vitest';
import { buildStaffTaskTools } from './staff-task.tools';
import type { StaffTasksService } from '../services/staff-tasks.service';

/**
 * 员工端任务写操作工具（create_tasks / urge_task / reschedule_task）：
 * 钉四条底线——范围参数不进 urge/reschedule 入参、SELF 身份透传服务端 403（工具层
 * 不做第二套判定）、范围外任务 id 由服务端 404、时间参数格式错误不落到 service。
 */
function taskView(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task_1',
    title: '回访王女士',
    taskType: 'STAFF_FOLLOW_UP',
    status: 'PENDING',
    priority: 10,
    triggerAt: '2026-12-12T02:00:00.000Z',
    payload: { urgeCount: 1 },
    ...overrides,
  };
}

const STORE_CTX = {
  adminId: 'acct_1',
  staffExtId: 12,
  staffScope: 'STORE' as const,
  staffDealerId: 88,
  staffName: '店长小林',
};

const SELF_CTX = { ...STORE_CTX, staffScope: 'SELF' as const };

function buildTools(overrides: Record<string, unknown> = {}) {
  const raw = {
    create: vi.fn(async (..._args: unknown[]) => taskView()),
    urge: vi.fn(async (..._args: unknown[]) => taskView()),
    reschedule: vi.fn(async (..._args: unknown[]) => taskView()),
  };
  Object.assign(raw, overrides);
  const tasks = raw as unknown as StaffTasksService;
  return { tools: buildStaffTaskTools(tasks), tasks, raw };
}

describe('staff-task.tools', () => {
  it('三工具注册；urge/reschedule 的 inputSchema 不含范围参数（目标线索也不收）', () => {
    const { tools } = buildTools();
    expect(tools.map((t) => t.name)).toEqual(['create_tasks', 'urge_task', 'reschedule_task']);
    for (const name of ['urge_task', 'reschedule_task']) {
      const json = JSON.stringify(tools.find((t) => t.name === name)!.inputSchema._def);
      for (const banned of [
        'staffAccountId',
        'beauticianExternalId',
        'dealerExternalId',
        'storeId',
        'staffUserId',
        'dealerId',
      ]) {
        expect(json).not.toContain(banned);
      }
    }
  });

  it('urge：会话身份从 ctx 构造，service.urge 收 (staff, taskId, note)', async () => {
    const { tools, tasks } = buildTools();
    const urge = tools.find((t) => t.name === 'urge_task')!;
    const result = await urge.execute({ taskId: 'task_1', note: '顾客今天到店' }, STORE_CTX);
    expect(tasks.urge).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct_1', scope: 'STORE', dealerId: 88 }),
      'task_1',
      '顾客今天到店',
    );
    expect(result.summary).toContain('已催办');
    expect(result.urgeCount).toBe(1);
  });

  it('urge：SELF 身份不做工具层拦截，透传 service 403（错误原样上抛给注册表）', async () => {
    const { tools, tasks } = buildTools({
      urge: vi.fn(async () => {
        throw new Error('本人身份不可催办');
      }),
    });
    const urge = tools.find((t) => t.name === 'urge_task')!;
    await expect(urge.execute({ taskId: 'task_1' }, SELF_CTX)).rejects.toThrow('本人身份不可催办');
    // 关键断言：SELF 会话也调用了 service（权限判定只发生在服务端一处）
    expect(tasks.urge).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'SELF' }),
      'task_1',
      undefined,
    );
  });

  it('urge：范围外任务 id → service 404 原样透传（不泄露存在性由服务端范围过滤保证）', async () => {
    const { tools } = buildTools({
      urge: vi.fn(async () => {
        throw new Error('任务不存在');
      }),
    });
    const urge = tools.find((t) => t.name === 'urge_task')!;
    await expect(urge.execute({ taskId: 'task_other' }, STORE_CTX)).rejects.toThrow('任务不存在');
  });

  it('urge：缺 taskId 直接拒绝，不触达 service', async () => {
    const { tools, tasks } = buildTools();
    const urge = tools.find((t) => t.name === 'urge_task')!;
    await expect(urge.execute({}, STORE_CTX)).rejects.toThrow('taskId 不能为空');
    expect(tasks.urge).not.toHaveBeenCalled();
  });

  it('reschedule：合法 ISO 时间转 Date 后落 service（带 reason）', async () => {
    const { tools, raw } = buildTools();
    const reschedule = tools.find((t) => t.name === 'reschedule_task')!;
    const result = await reschedule.execute(
      { taskId: 'task_1', triggerAt: '2026-12-18T10:00:00+08:00', reason: '顾客出差' },
      STORE_CTX,
    );
    const input = raw.reschedule.mock.calls[0][2] as { triggerAt: Date; reason?: string };
    expect(input.triggerAt).toBeInstanceOf(Date);
    expect(input.triggerAt.getUTCFullYear()).toBe(2026);
    expect(input.reason).toBe('顾客出差');
    expect(result.summary).toContain('改期到');
  });

  it('reschedule：SELF 身份透传 service 403（权限判定在服务端）', async () => {
    const { tools, tasks } = buildTools({
      reschedule: vi.fn(async () => {
        throw new Error('本人身份不可改期');
      }),
    });
    const reschedule = tools.find((t) => t.name === 'reschedule_task')!;
    await expect(
      reschedule.execute({ taskId: 'task_1', triggerAt: '2026-12-18T10:00:00+08:00' }, SELF_CTX),
    ).rejects.toThrow('本人身份不可改期');
    expect(tasks.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'SELF' }),
      'task_1',
      expect.objectContaining({ triggerAt: expect.any(Date) }),
    );
  });

  it('reschedule：时间格式错误/缺失直接拒绝，不触达 service', async () => {
    const { tools, tasks } = buildTools();
    const reschedule = tools.find((t) => t.name === 'reschedule_task')!;
    await expect(
      reschedule.execute({ taskId: 'task_1', triggerAt: '周五下午' }, STORE_CTX),
    ).rejects.toThrow('triggerAt 格式不正确');
    await expect(reschedule.execute({ taskId: 'task_1' }, STORE_CTX)).rejects.toThrow(
      'triggerAt 不能为空',
    );
    expect(tasks.reschedule).not.toHaveBeenCalled();
  });

  it('会话上下文缺失（缺 staffScope/staffDealerId）→ 编程错误直接抛', async () => {
    const { tools } = buildTools();
    const urge = tools.find((t) => t.name === 'urge_task')!;
    await expect(urge.execute({ taskId: 'task_1' }, { adminId: 'acct_1' })).rejects.toThrow(
      '员工会话上下文缺失',
    );
  });
});
