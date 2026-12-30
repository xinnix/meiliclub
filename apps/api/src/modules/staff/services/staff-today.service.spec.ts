import { describe, expect, it, vi } from 'vitest';
import { StaffTodayService, staffDayKey } from './staff-today.service';
import type { StaffIdentity } from '../staff.tokens';

const NOW = new Date('2026-12-07T04:00:00.000Z'); // UTC+8 12-07 12:00

function makeStaff(overrides: Partial<StaffIdentity> = {}): StaffIdentity {
  return {
    accountId: 'acct_1',
    staffExtId: 12,
    scope: 'STORE',
    dealerId: 88,
    name: '张小丽',
    identities: [],
    ...overrides,
  };
}

/** mono overview 全字段就绪形态（myPerformanceMonth/mySalePoints 为 P1 扩展） */
const OVERVIEW = {
  stockTotal: 120,
  warningCount: 3,
  transfersInFlight: 2,
  soldTotal: 50,
  soldToday: 12,
  myPerformanceMonth: 7,
  mySalePoints: 1250,
};

function setup(
  opts: {
    degraded?: boolean;
    redisAvailable?: boolean;
    overview?: Record<string, unknown> | Error;
  } = {},
) {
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
    // 四个基础计数 + 美容师回访计数统一回 1（完成率 1/(1+1)=50%）
    count: vi.fn(async () => 1),
  };
  const mono: any = {
    queryOverview: vi.fn(async () => {
      if (opts.overview instanceof Error) throw opts.overview;
      return opts.overview ?? OVERVIEW;
    }),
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
    service: new StaffTodayService(prisma, scope, ai, redis, mono),
    ai,
    redis,
    copilotTask,
    scope,
    mono,
  };
}

/** 回访计数查询（美容师形态专属）是否带三类 taskType 白名单 */
function hasFollowUpCountQuery(copilotTask: { count: ReturnType<typeof vi.fn> }): boolean {
  return copilotTask.count.mock.calls.some((call) =>
    JSON.stringify(call[0]?.where).includes('REPURCHASE_REMIND'),
  );
}

describe('StaffTodayService（早报 / 当日缓存 / 模型故障降级）', () => {
  it('UTC+8 日期键', () => {
    expect(staffDayKey(new Date('2026-12-07T15:59:00.000Z'))).toBe('2026-12-07');
    expect(staffDayKey(new Date('2026-12-07T16:00:00.000Z'))).toBe('2026-12-08');
  });

  it('首开生成早报 + 今日待办 + 速览（本地数据）', async () => {
    const { service, ai, copilotTask } = setup();
    const view = await service.getToday(makeStaff(), NOW);
    expect(ai.generate).toHaveBeenCalledTimes(1);
    expect(view.date).toBe('2026-12-07');
    expect(view.cached).toBe(false);
    expect(view.todos).toHaveLength(1);
    expect(view.todos[0].title).toContain('TR001');
    expect(view.briefing).toBe('模型早报：先处理 TR001。');
    // 速览/待办都走范围过滤
    expect(copilotTask.findMany).toHaveBeenCalledTimes(1);
  });

  it('待办返回 taskTypeLabel 中文标签 + 历史标题 wx_ 占位清洗', async () => {
    const { service, copilotTask, ai } = setup();
    copilotTask.findMany.mockResolvedValueOnce([
      {
        id: 't_wx',
        title: 'wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM 领取了到店券，请准备接待',
        taskType: 'RECEPTION_PREP',
        status: 'PENDING',
        priority: 20,
        triggerAt: NOW,
        subjectType: 'USER',
        subjectRef: 'u1',
        actionKey: 'go_reception',
        outcome: null,
      },
    ]);
    const view = await service.getToday(makeStaff(), NOW);
    expect(view.todos[0].taskTypeLabel).toBe('接待准备');
    expect(view.todos[0].title).toBe('顾客 领取了到店券，请准备接待');
    expect(String(ai.generate.mock.calls[0][0].userContent)).not.toContain('wx_');
  });

  it('模型故障退模板文案「今天有 N 件待办，最紧要的是 X」', async () => {
    const { service } = setup({ degraded: true });
    const view = await service.getToday(makeStaff(), NOW);
    expect(view.degraded).toBe(true);
    expect(view.briefing).toContain('今天有 1 件待办');
    expect(view.briefing).toContain('TR001');
  });

  it('结果当日缓存：同一天二次打开不再调模型', async () => {
    const { service, ai } = setup();
    await service.getToday(makeStaff(), NOW);
    const second = await service.getToday(makeStaff(), NOW);
    expect(ai.generate).toHaveBeenCalledTimes(1);
    expect(second.cached).toBe(true);
    expect(second.briefing).toBe('模型早报：先处理 TR001。');
  });

  it('跨天不复用缓存（新的一天重新生成）', async () => {
    const { service, ai } = setup();
    await service.getToday(makeStaff(), NOW);
    await service.getToday(makeStaff(), new Date('2026-12-08T04:00:00.000Z'));
    expect(ai.generate).toHaveBeenCalledTimes(2);
  });

  it('Redis 可用时走 Redis 缓存（metrics 随 view 进缓存）', async () => {
    const { service, redis } = setup({ redisAvailable: true });
    await service.getToday(makeStaff(), NOW);
    expect(redis.set).toHaveBeenCalledTimes(1);
    const written = redis.set.mock.calls[0][1];
    expect(written.glance.metrics).toHaveLength(4);
    redis.get.mockResolvedValueOnce({
      date: '2026-12-07',
      briefing: '缓存早报',
      degraded: false,
      todos: [],
      glance: {
        pendingCount: 0,
        doneTodayCount: 0,
        overdueCount: 0,
        urgentCount: 0,
        counts: { pendingCount: 0, doneTodayCount: 0, overdueCount: 0, urgentCount: 0 },
        metrics: [],
      },
      cached: false,
    });
    const view = await service.getToday(makeStaff(), NOW);
    expect(view.cached).toBe(true);
    expect(view.briefing).toBe('缓存早报');
  });
});

describe('StaffTodayService glance（P1 角色化：counts 保留 + 按形态 metrics）', () => {
  it('店长（STORE）：门店四项 metrics，counts 与平铺四键同源保留', async () => {
    const { service, mono } = setup();
    const view = await service.getToday(makeStaff(), NOW);
    // mono 概览按操作人查询
    expect(mono.queryOverview).toHaveBeenCalledWith(12);
    expect(view.glance.metrics).toEqual([
      { key: 'soldToday', label: '本店今日售出', value: '12', tone: '' },
      { key: 'transfersInFlight', label: '在途单', value: '2', tone: '' },
      { key: 'warningCount', label: '低库存品种', value: '3', tone: 'warn' },
      { key: 'taskCompletionRate', label: '店内任务完成率', value: '50%', tone: '' },
    ]);
    // counts 保留（对象 + 平铺两份同源，老客户端兜底靠平铺）
    expect(view.glance.counts).toEqual({
      pendingCount: 1,
      doneTodayCount: 1,
      overdueCount: 1,
      urgentCount: 1,
    });
    expect(view.glance.pendingCount).toBe(1);
    expect(view.glance.doneTodayCount).toBe(1);
    expect(view.glance.overdueCount).toBe(1);
    expect(view.glance.urgentCount).toBe(1);
  });

  it('美导（SELF+guide）：本月登记业绩 + 今日待办', async () => {
    const { service, mono } = setup();
    const view = await service.getToday(makeStaff({ scope: 'SELF', identities: ['guide'] }), NOW);
    expect(mono.queryOverview).toHaveBeenCalledTimes(1);
    expect(view.glance.metrics.map((m) => [m.key, m.value])).toEqual([
      ['myPerformanceMonth', '7'],
      ['pendingCount', '1'],
    ]);
  });

  it('guide 优先于 expert（脏数据两者并存时仍为 trainer 形态）', async () => {
    const { service } = setup();
    const view = await service.getToday(
      makeStaff({ scope: 'SELF', identities: ['expert', 'guide'] }),
      NOW,
    );
    expect(view.glance.metrics.map((m) => m.key)).toEqual(['myPerformanceMonth', 'pendingCount']);
  });

  it('美容师（SELF+expert）：积分余额 + 本店今日售出 + 待办回访（三类 taskType 白名单计数）', async () => {
    const { service, copilotTask } = setup();
    const view = await service.getToday(makeStaff({ scope: 'SELF', identities: ['expert'] }), NOW);
    expect(view.glance.metrics.map((m) => [m.key, m.value])).toEqual([
      ['mySalePoints', '1250'],
      ['soldToday', '12'],
      ['followUpCount', '1'],
    ]);
    expect(hasFollowUpCountQuery(copilotTask)).toBe(true);
  });

  it('负责人（DEALER）：辖区三指标 + 辖区完成率（低库存 warn）', async () => {
    const { service, copilotTask } = setup();
    const view = await service.getToday(makeStaff({ scope: 'DEALER' }), NOW);
    expect(view.glance.metrics).toEqual([
      { key: 'soldToday', label: '辖区今日售出', value: '12', tone: '' },
      { key: 'warningCount', label: '辖区库存预警', value: '3', tone: 'warn' },
      { key: 'transfersInFlight', label: '在途单', value: '2', tone: '' },
      { key: 'taskCompletionRate', label: '辖区任务完成率', value: '50%', tone: '' },
    ]);
    // 负责人形态不做回访白名单计数
    expect(hasFollowUpCountQuery(copilotTask)).toBe(false);
  });

  it('HQ：不形态化——metrics 空数组，mono 不调，counts 正常', async () => {
    const { service, mono, copilotTask } = setup();
    const view = await service.getToday(makeStaff({ scope: 'HQ' }), NOW);
    expect(view.glance.metrics).toEqual([]);
    expect(mono.queryOverview).not.toHaveBeenCalled();
    expect(view.glance.counts.pendingCount).toBe(1);
    expect(hasFollowUpCountQuery(copilotTask)).toBe(false);
  });

  it('SELF 无业务身份：未知形态兜底——metrics 空，mono 不调', async () => {
    const { service, mono } = setup();
    const view = await service.getToday(makeStaff({ scope: 'SELF', identities: [] }), NOW);
    expect(view.glance.metrics).toEqual([]);
    expect(mono.queryOverview).not.toHaveBeenCalled();
  });

  it('mono 概览失败：降级仅本地计数项，degraded 不置真（它只表达 AI 文本降级）', async () => {
    const { service, mono } = setup({ overview: new Error('timeout') });
    const view = await service.getToday(makeStaff(), NOW);
    expect(mono.queryOverview).toHaveBeenCalledTimes(1);
    expect(view.degraded).toBe(false);
    expect(view.glance.metrics).toEqual([
      { key: 'taskCompletionRate', label: '店内任务完成率', value: '50%', tone: '' },
    ]);
    expect(view.glance.counts).toEqual({
      pendingCount: 1,
      doneTodayCount: 1,
      overdueCount: 1,
      urgentCount: 1,
    });
  });

  it('mono 扩展未上线（无 mySalePoints/myPerformanceMonth）：对应格跳过，不造 0', async () => {
    const { service } = setup({
      overview: {
        stockTotal: 10,
        warningCount: 0,
        transfersInFlight: 0,
        soldTotal: 5,
        soldToday: 0,
      },
    });
    // 店长：warningCount=0 → tone 空，不 warn
    const manager = await service.getToday(makeStaff(), NOW);
    expect(manager.glance.metrics[2]).toEqual({
      key: 'warningCount',
      label: '低库存品种',
      value: '0',
      tone: '',
    });
    // 美容师：mySalePoints 缺失 → 该格消失，剩本店售出 + 回访（换 accountId 防撞上一例当日缓存）
    const beautician = await service.getToday(
      makeStaff({ accountId: 'acct_expert', scope: 'SELF', identities: ['expert'] }),
      NOW,
    );
    expect(beautician.glance.metrics.map((m) => m.key)).toEqual(['soldToday', 'followUpCount']);
  });

  it('无待办时完成率分母为 0 → 展示「—」，不抛除零', async () => {
    const { service, copilotTask } = setup({ overview: new Error('x') });
    copilotTask.count.mockResolvedValue(0);
    const view = await service.getToday(makeStaff(), NOW);
    expect(view.glance.metrics.find((m) => m.key === 'taskCompletionRate')?.value).toBe('—');
  });
});

describe('StaffTodayService 早报人设（P1 按形态四版）', () => {
  it('四形态各用人设，userContent 带 forma 与 metrics', async () => {
    const cases: Array<{
      staff: StaffIdentity;
      personaHead: string;
      forma: string;
    }> = [
      {
        staff: makeStaff({ scope: 'SELF', identities: ['expert'] }),
        personaHead: '你是门店美容师的工作助手',
        forma: 'beautician',
      },
      {
        staff: makeStaff({ scope: 'SELF', identities: ['guide'] }),
        personaHead: '你是经销商美导的工作助手',
        forma: 'trainer',
      },
      {
        staff: makeStaff({ scope: 'STORE' }),
        personaHead: '你是门店店长的工作助手',
        forma: 'manager',
      },
      {
        staff: makeStaff({ scope: 'DEALER' }),
        personaHead: '你是经销商负责人的工作助手',
        forma: 'owner',
      },
    ];
    for (const c of cases) {
      const { service, ai } = setup();
      await service.getToday(c.staff, NOW);
      const call = ai.generate.mock.calls[0][0];
      expect(call.systemPrompt.startsWith(c.personaHead)).toBe(true);
      const content = JSON.parse(call.userContent);
      expect(content.forma).toBe(c.forma);
      expect(Array.isArray(content.glance.metrics)).toBe(true);
      expect(content.glance.counts).toBeTruthy();
    }
  });

  it('HQ 与未知形态沿用原「门店店长」文案兜底', async () => {
    for (const staff of [
      makeStaff({ scope: 'HQ' }),
      makeStaff({ scope: 'SELF', identities: [] }),
    ]) {
      const { service, ai } = setup();
      await service.getToday(staff, NOW);
      const call = ai.generate.mock.calls[0][0];
      expect(call.systemPrompt.startsWith('你是门店店长的工作助手')).toBe(true);
      expect(JSON.parse(call.userContent).forma).toBe('HQ');
    }
  });

  it('模型不可用且形态 owner：模板降级路径不变（不因形态失败）', async () => {
    const { service } = setup({ degraded: true });
    const view = await service.getToday(makeStaff({ scope: 'DEALER' }), NOW);
    expect(view.degraded).toBe(true);
    expect(view.briefing).toContain('今天有 1 件待办');
    expect(view.briefing).toContain('TR001');
  });
});
