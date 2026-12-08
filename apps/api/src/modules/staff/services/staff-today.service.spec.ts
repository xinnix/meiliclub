import { describe, expect, it, vi } from 'vitest';
import { StaffTodayService, staffDayKey } from './staff-today.service';
import type { StaffIdentity } from '../staff.tokens';

const STAFF: StaffIdentity = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
};

const NOW = new Date('2026-12-07T04:00:00.000Z'); // UTC+8 12-07 12:00

function setup(opts: { degraded?: boolean; redisAvailable?: boolean } = {}) {
  const copilotTask = {
    findMany: vi.fn(async () => [
      {
        id: 't1',
        title: '流转单 TR001 已发出，请安排收货',
        taskType: 'RECEIVE_PENDING',
        status: 'PENDING',
        priority: 20,
        triggerAt: NOW,
        subjectType: 'TRANSFER',
        subjectRef: 'TR001',
        actionKey: 'go_transfer',
        outcome: null,
      },
    ]),
    count: vi.fn(async () => 1),
  };
  const prisma: any = { copilotTask };
  const scope: any = { with: vi.fn((_s, extra = {}) => ({ surface: 'STAFFAPP', ...extra })) };
  const ai: any = {
    generate: vi.fn(async ({ fallbackText }: any) => ({
      text: opts.degraded ? fallbackText : '模型早报：先处理 TR001。',
      degraded: opts.degraded ?? false,
    })),
  };
  const redis: any = {
    isAvailable: vi.fn(() => opts.redisAvailable ?? false),
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  };
  return {
    service: new StaffTodayService(prisma, scope, ai, redis),
    ai,
    redis,
    copilotTask,
    scope,
  };
}

describe('StaffTodayService（早报 / 当日缓存 / 模型故障降级）', () => {
  it('UTC+8 日期键', () => {
    expect(staffDayKey(new Date('2026-12-07T15:59:00.000Z'))).toBe('2026-12-07');
    expect(staffDayKey(new Date('2026-12-07T16:00:00.000Z'))).toBe('2026-12-08');
  });

  it('首开生成早报 + 今日待办 + 速览（本地数据）', async () => {
    const { service, ai, copilotTask } = setup();
    const view = await service.getToday(STAFF, NOW);
    expect(ai.generate).toHaveBeenCalledTimes(1);
    expect(view.date).toBe('2026-12-07');
    expect(view.cached).toBe(false);
    expect(view.todos).toHaveLength(1);
    expect(view.todos[0].title).toContain('TR001');
    expect(view.glance).toEqual({
      pendingCount: 1,
      doneTodayCount: 1,
      overdueCount: 1,
      urgentCount: 1,
    });
    expect(view.briefing).toBe('模型早报：先处理 TR001。');
    // 速览/待办都走范围过滤
    expect(copilotTask.findMany).toHaveBeenCalledTimes(1);
  });

  it('模型故障退模板文案「今天有 N 件待办，最紧要的是 X」', async () => {
    const { service } = setup({ degraded: true });
    const view = await service.getToday(STAFF, NOW);
    expect(view.degraded).toBe(true);
    expect(view.briefing).toContain('今天有 1 件待办');
    expect(view.briefing).toContain('TR001');
  });

  it('结果当日缓存：同一天二次打开不再调模型', async () => {
    const { service, ai } = setup();
    await service.getToday(STAFF, NOW);
    const second = await service.getToday(STAFF, NOW);
    expect(ai.generate).toHaveBeenCalledTimes(1);
    expect(second.cached).toBe(true);
    expect(second.briefing).toBe('模型早报：先处理 TR001。');
  });

  it('跨天不复用缓存（新的一天重新生成）', async () => {
    const { service, ai } = setup();
    await service.getToday(STAFF, NOW);
    await service.getToday(STAFF, new Date('2026-12-08T04:00:00.000Z'));
    expect(ai.generate).toHaveBeenCalledTimes(2);
  });

  it('Redis 可用时走 Redis 缓存', async () => {
    const { service, redis } = setup({ redisAvailable: true });
    await service.getToday(STAFF, NOW);
    expect(redis.set).toHaveBeenCalledTimes(1);
    redis.get.mockResolvedValueOnce({
      date: '2026-12-07',
      briefing: '缓存早报',
      degraded: false,
      todos: [],
      glance: { pendingCount: 0, doneTodayCount: 0, overdueCount: 0, urgentCount: 0 },
      cached: false,
    });
    const view = await service.getToday(STAFF, NOW);
    expect(view.cached).toBe(true);
    expect(view.briefing).toBe('缓存早报');
  });
});
