import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentTriggerDispatcherService } from './agent-trigger-dispatcher.service';
import { AgentTriggerRunnerService } from './agent-trigger-runner.service';
vi.mock('../../agent-runtime/services/overview-agg', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agent-runtime/services/overview-agg')>();
  return {
    ...actual,
    computeOverview: vi.fn().mockResolvedValue({
      totals: { orders: 12, gmvFen: 100_000 },
      funnel: {},
      todos: {},
      copilot: {},
    }),
  };
});

import { computeNextRunAt } from './compute-next-run';

/**
 * Agent 触发器 dispatcher + runner（三期）：
 * - 门控关闭不扫表；CAS 抢占 count===0 不建 AgentRun；成功/失败写终态 + durationMs/error
 * - 三个动作执行器：GENERATE_TASK（sourceType/sourceId/maxCount/PENDING 排除）、
 *   PROFILE_REFRESH（委托 refreshStaleBatch）、SUMMARY_REPORT（LLM 失败 narrative=null 仍成功）
 * - computeNextRunAt 纯函数跨日边界
 */

function makeDispatcher(overrides: Record<string, any> = {}) {
  const triggerRow = {
    id: 't1',
    name: '测试触发器',
    action: 'GENERATE_TASK',
    schedule: 'HOURLY',
    enabled: true,
    params: { title: '跟进', maxCount: 2, idleDays: 3 },
    nextRunAt: new Date('2026-10-12T02:00:00Z'),
    ...overrides.trigger,
  };
  const prisma: any = {
    agentTrigger: {
      findMany: vi.fn().mockResolvedValue(overrides.due ?? []),
      findUnique: vi.fn().mockResolvedValue(triggerRow),
      updateMany: vi.fn().mockResolvedValue({ count: overrides.claimCount ?? 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    agentRun: {
      create: vi.fn().mockResolvedValue({ id: 'run_1' }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const settings: any = { get: vi.fn((k: string) => overrides.settings?.[k]) };
  const runner: any = { execute: vi.fn().mockResolvedValue({ created: 1 }) };
  const eventEmitter: any = { emit: vi.fn() };
  const dispatcher = new AgentTriggerDispatcherService(prisma, settings, runner, eventEmitter);
  (dispatcher as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { dispatcher, prisma, settings, runner, eventEmitter };
}

describe('AgentTriggerDispatcherService', () => {
  it('门控关闭（非 true）→ 不扫表零动作', async () => {
    const { dispatcher, prisma } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: undefined },
    });
    await dispatcher.dispatch();
    expect(prisma.agentTrigger.findMany).not.toHaveBeenCalled();
  });

  it('门控开启 → 扫表并对到期触发器 CAS 抢占 + 建审计行', async () => {
    const nextRunAt = new Date('2026-10-12T02:00:00Z');
    const { dispatcher, prisma, runner } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 't1', nextRunAt, schedule: 'HOURLY' }],
      trigger: {},
    });
    await dispatcher.dispatch();
    expect(prisma.agentTrigger.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 't1', nextRunAt }),
      }),
    );
    expect(prisma.agentRun.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'RUNNING' }) }),
    );
    expect(runner.execute).toHaveBeenCalledTimes(1);
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run_1' },
        data: expect.objectContaining({ status: 'SUCCEEDED' }),
      }),
    );
  });

  it('CAS 抢占失败（count=0，并发抢占）→ 静默跳过不建 AgentRun', async () => {
    const { dispatcher, prisma } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 't1', nextRunAt: new Date(), schedule: 'HOURLY' }],
      claimCount: 0,
    });
    await dispatcher.dispatch();
    expect(prisma.agentRun.create).not.toHaveBeenCalled();
  });

  it('runner throw → AgentRun FAILED + error 截断', async () => {
    const { dispatcher, prisma, runner } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 't1', nextRunAt: new Date(), schedule: 'HOURLY' }],
    });
    runner.execute.mockRejectedValue(new Error('LLM 爆了'));
    await dispatcher.dispatch();
    const call = prisma.agentRun.update.mock.calls.find(
      (c: any[]) => c[0].data.status === 'FAILED',
    );
    expect(call).toBeTruthy();
    expect(call[0].data.error).toContain('LLM 爆了');
  });

  it('R2 消费证明：STAFF_DAILY_REPORT 触发行到期 → 进扫表结果并被执行（扫表 where 无 action 过滤，新 action 行天然被消费）', async () => {
    const { dispatcher, prisma, runner } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 'staff-daily-report', nextRunAt: new Date(), schedule: 'DAILY_20' }],
      trigger: { id: 'staff-daily-report', action: 'STAFF_DAILY_REPORT', schedule: 'DAILY_20' },
    });
    await dispatcher.dispatch();
    // 扫表查询只按 enabled + nextRunAt 过滤（无 action 白名单），seed 的员工日报行到期即被消费
    expect(prisma.agentTrigger.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { enabled: true, nextRunAt: { lte: expect.any(Date) } },
      }),
    );
    expect(runner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'staff-daily-report', action: 'STAFF_DAILY_REPORT' }),
      'run_1',
      expect.anything(),
    );
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUCCEEDED' }),
      }),
    );
  });
});

describe('computeNextRunAt', () => {
  const base = new Date('2026-10-12T10:30:00');
  it('HOURLY → 下一个整点（严格晚于 from）', () => {
    expect(computeNextRunAt('HOURLY', base).getHours()).toBe(11);
    expect(computeNextRunAt('HOURLY', base).getMinutes()).toBe(0);
  });
  it('DAILY_09：当日 09:00 已过 → 明天 09:00', () => {
    const next = computeNextRunAt('DAILY_09', base);
    expect(next.getDate()).toBe(13);
    expect(next.getHours()).toBe(9);
  });
  it('DAILY_20：当日未到 → 今天 20:00（员工日报默认时刻，M4-B）', () => {
    const next = computeNextRunAt('DAILY_20', base);
    expect(next.getDate()).toBe(12);
    expect(next.getHours()).toBe(20);
  });
  it('DAILY_21：当日未到 → 今天 21:00', () => {
    const next = computeNextRunAt('DAILY_21', base);
    expect(next.getDate()).toBe(12);
    expect(next.getHours()).toBe(21);
  });
  it('ON_EVENT → null 不排程（事件驱动，由 dispatcher 监听器接管）', () => {
    expect(computeNextRunAt('ON_EVENT', base)).toBeNull();
  });
});

describe('AgentTriggerDispatcherService.dispatchEventDriven（事件驱动触发）', () => {
  const event = { id: 'evt_1', type: 'trade.order_paid' } as any;

  it('门控关闭 → 零动作', async () => {
    const { dispatcher, prisma } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: undefined },
    });
    await dispatcher.dispatchEventDriven(event);
    expect(prisma.agentTrigger.findMany).not.toHaveBeenCalled();
  });

  it('匹配 ON_EVENT 触发器 → 建 AgentRun 带 eventId + 执行成功 + lastRunAt 推进', async () => {
    const { dispatcher, prisma, runner } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 't1', schedule: 'ON_EVENT' } as any],
    });
    await dispatcher.dispatchEventDriven(event);
    expect(prisma.agentTrigger.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          schedule: 'ON_EVENT',
          eventType: 'trade.order_paid',
        }),
      }),
    );
    expect(prisma.agentRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ triggerId: 't1', eventId: 'evt_1' }),
      }),
    );
    expect(prisma.agentTrigger.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastRunAt: expect.any(Date) }) }),
    );
    expect(runner.execute).toHaveBeenCalled();
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) }),
    );
  });

  it('同 trigger+event 已跑过（P2002）→ 静默跳过不执行', async () => {
    const { dispatcher, prisma, runner } = makeDispatcher({
      settings: { AGENT_TRIGGER_ENABLED: 'true' },
      due: [{ id: 't1', schedule: 'ON_EVENT' } as any],
    });
    prisma.agentRun.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    await dispatcher.dispatchEventDriven(event);
    expect(runner.execute).not.toHaveBeenCalled();
  });

  it('无匹配触发器 → 不建 run', async () => {
    const { dispatcher, prisma } = makeDispatcher({ due: [] });
    await dispatcher.dispatchEventDriven(event);
    expect(prisma.agentRun.create).not.toHaveBeenCalled();
  });
});

function makeRunner(overrides: Record<string, any> = {}) {
  const prisma: any = {
    contact: {
      findMany: vi
        .fn()
        .mockResolvedValue(overrides.contacts ?? [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }]),
    },
    copilotTask: { findMany: vi.fn().mockResolvedValue(overrides.busy ?? []) },
  };
  const copilotTaskService: any = { createTask: vi.fn().mockResolvedValue({ id: 'task_1' }) };
  const customerProfileService: any = {
    refreshStaleBatch: vi.fn().mockResolvedValue({ scanned: 5, refreshed: 4, failed: 1 }),
  };
  const agentResolver: any = {
    resolve: vi.fn().mockResolvedValue({
      enabled: true,
      apiUrl: 'http://llm',
      apiKey: 'key',
      model: 'm',
      temperature: 0.3,
      thinkingParam: undefined,
    }),
  };
  const llmClient: any = {
    isConfigured: vi.fn().mockReturnValue(true),
    chat: vi.fn().mockResolvedValue('昨日销售平稳，订单 12 单。'),
  };
  const staffDailyReport: any = {
    generateForRun: vi
      .fn()
      .mockResolvedValue({ date: '', generated: 0, degraded: 0, failed: 0, persons: [] }),
  };
  const storeHealth: any = {
    snapshotForDate: vi.fn().mockResolvedValue({
      date: '2026-12-09',
      stores: 0,
      succeeded: 0,
      failed: 0,
      grades: {},
      missingTop: [],
    }),
  };
  const runner = new AgentTriggerRunnerService(
    prisma,
    copilotTaskService,
    customerProfileService,
    agentResolver,
    llmClient,
    staffDailyReport,
    storeHealth,
  );
  (runner as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    runner,
    prisma,
    copilotTaskService,
    customerProfileService,
    llmClient,
    staffDailyReport,
  };
}

describe('AgentTriggerRunnerService', () => {
  it('GENERATE_TASK：sourceType=AGENT_TRIGGER + sourceId=runId:contactId + maxCount 截断', async () => {
    const { runner, copilotTaskService } = makeRunner();
    const out = (await runner.execute({ id: 't1', name: 'x', action: 'GENERATE_TASK' }, 'run_1', {
      title: '关怀跟进',
      maxCount: 2,
      idleDays: 3,
    })) as any;
    expect(out.created).toBe(2);
    expect(out.scanned).toBe(3);
    expect(copilotTaskService.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: 'c1',
        taskType: 'FOLLOW_UP',
        sourceType: 'AGENT_TRIGGER',
        sourceId: 'run_1:c1',
        title: '关怀跟进',
      }),
    );
  });

  it('GENERATE_TASK：PENDING FOLLOW_UP 已有的客户跳过（防堆积）', async () => {
    const { runner, copilotTaskService } = makeRunner({
      busy: [{ contactId: 'c1' }, { contactId: 'c3' }],
    });
    const out = (await runner.execute({ id: 't1', name: 'x', action: 'GENERATE_TASK' }, 'run_1', {
      title: 't',
      maxCount: 10,
      idleDays: 3,
    })) as any;
    expect(out.created).toBe(1);
    expect(out.skippedExisting).toBe(2);
    expect(copilotTaskService.createTask).toHaveBeenCalledTimes(1);
  });

  it('PROFILE_REFRESH：委托 customerProfileService.refreshStaleBatch', async () => {
    const { runner, customerProfileService } = makeRunner();
    const out = (await runner.execute({ id: 't1', name: 'x', action: 'PROFILE_REFRESH' }, 'run_1', {
      maxCount: 50,
    })) as any;
    expect(customerProfileService.refreshStaleBatch).toHaveBeenCalledWith(50);
    expect(out.refreshed).toBe(4);
  });

  it('STAFF_DAILY_REPORT：委托 staffDailyReport.generateForRun（扇出按 trigger 行，父 run 只是审计壳）', async () => {
    const { runner, staffDailyReport } = makeRunner();
    (staffDailyReport.generateForRun as any).mockResolvedValue({
      date: '2026-12-09',
      generated: 2,
      degraded: 0,
      failed: 0,
      persons: [],
    });
    const out = (await runner.execute(
      { id: 'staff-daily-report', name: '员工日报', action: 'STAFF_DAILY_REPORT' },
      'run_parent',
      {},
    )) as any;
    expect(staffDailyReport.generateForRun).toHaveBeenCalledWith('staff-daily-report');
    expect(out.generated).toBe(2);
  });

  it('SUMMARY_REPORT：metrics + narrative；LLM throw → narrative=null 仍产出', async () => {
    const { runner, llmClient } = makeRunner();
    const out = (await runner.execute(
      { id: 't1', name: 'x', action: 'SUMMARY_REPORT' },
      'run_1',
      {},
    )) as any;
    expect(out.window).toBeTruthy();
    expect(out.narrative).toBe('昨日销售平稳，订单 12 单。');

    llmClient.chat.mockRejectedValue(new Error('LLM 超时'));
    const out2 = (await runner.execute(
      { id: 't1', name: 'x', action: 'SUMMARY_REPORT' },
      'run_2',
      {},
    )) as any;
    expect(out2.narrative).toBeNull();
    expect(out2.metrics).toBeTruthy();
  });
});

/**
 * 扫表频率提高后（每小时 → 每 5 分钟）的核心安全保证：
 * 同一到点触发器被连续多次扫到，CAS 只能让一个执行者推进水位，其余静默跳过。
 * 这条保证是「提高频率」的前提，破坏它就会重复建日报任务/重复推日报。
 */
describe('高频扫表下的幂等（CAS 守卫）', () => {
  it('同一触发器被扫到两次，只执行一次（第二次 CAS count=0）', async () => {
    const nextRunAt = new Date('2026-10-12T02:00:00Z');
    const prisma: any = {
      agentTrigger: {
        // 两次扫表都扫到同一行（模拟 5 分钟内多次 Cron 命中）
        findMany: vi.fn().mockResolvedValue([{ id: 't1', nextRunAt, schedule: 'DAILY_09' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 't1',
          name: '经营日报',
          action: 'SUMMARY_REPORT',
          schedule: 'DAILY_09',
          params: {},
        }),
        // 首次抢占成功，第二次被前一次推进了水位 → count=0
        updateMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        update: vi.fn().mockResolvedValue({}),
      },
      agentRun: {
        create: vi.fn().mockResolvedValue({ id: 'run_1' }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const settings: any = { get: vi.fn(() => 'true') };
    const runner: any = { execute: vi.fn().mockResolvedValue({ ok: true }) };
    const eventEmitter: any = { emit: vi.fn() };
    const dispatcher = new AgentTriggerDispatcherService(prisma, settings, runner, eventEmitter);
    (dispatcher as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await dispatcher.dispatch(); // 第一次：抢占成功 → 执行
    await dispatcher.dispatch(); // 第二次：CAS 失败 → 跳过

    expect(runner.execute).toHaveBeenCalledTimes(1);
    expect(prisma.agentRun.create).toHaveBeenCalledTimes(1);
    // 成功广播也只发一次（防重复推日报）
    expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
  });
});
