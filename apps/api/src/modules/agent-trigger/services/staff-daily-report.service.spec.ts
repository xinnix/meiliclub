import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffDailyReportService } from './staff-daily-report.service';
import { STAFF_DAILY_REPORT_READY } from './agent-run-events';
import { StaffAiTextService } from '../../staff/services/staff-ai-text.service';
import { StaffTasksService } from '../../staff/services/staff-tasks.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { StaffAgentAuditService } from '../../staff/services/staff-agent-audit.service';

/**
 * M4-B 员工日报扇出（验收硬标准）：
 * - 扇出：STORE+DEALER 各生成一条子 AgentRun（含本人范围数字），美导(SELF)不收、无运行记录；
 * - 范围红线：数字查询按 StaffIdentity 服务端解析（count where 分形断言），无范围入参；
 * - 单人失败隔离：一人取数抛错 → FAILED 子 run，另一人照常生成；
 * - 模板兜底：模型不可用（enabled=false）→ narrative=模板含数字 + staff_agent_runs 审计 DEGRADED；
 * - 手机号红线：账号行带 phone 也不出现在 LLM userContent / 事件载荷 / AgentRun output。
 */

const ACCOUNTS = [
  {
    id: 'acct_store',
    staffExtId: 101,
    name: '店长甲',
    phone: '13800001111',
    scope: 'STORE',
    dealerId: 11,
    dealerName: '一号店',
    identities: [{ type: 'expert', extId: 1001 }],
  },
  {
    id: 'acct_dealer',
    staffExtId: 201,
    name: '经销商乙',
    phone: '13800002222',
    scope: 'DEALER',
    dealerId: 20,
    dealerName: '华东区',
    identities: [{ type: 'guide', extId: 2001 }],
  },
  {
    id: 'acct_self',
    staffExtId: 301,
    name: '美导丙',
    phone: '13800003333',
    scope: 'SELF',
    dealerId: 11,
    dealerName: '一号店',
    identities: [{ type: 'guide', extId: 3001 }],
  },
];

/** count 按 where 分形返回不同数字：STORE 形状（含 staffAccountId）与 DEALER 形状分开计数 */
function makeScopeAwareCount(storeQueue: number[], dealerQueue: number[]) {
  return vi.fn(async ({ where }: { where: unknown }) => {
    const s = JSON.stringify(where);
    if (s.includes('"staffAccountId":"acct_store"')) return storeQueue.shift() ?? 0;
    if (s.includes('"dealerExternalId"') || s.includes('"dealerPath"')) {
      return dealerQueue.shift() ?? 0;
    }
    return 0;
  });
}

type Spec = {
  service: StaffDailyReportService;
  prisma: any;
  tasks: any;
  ai: any;
  emitter: any;
};

function makeSpec(
  opts: {
    storeCounts?: number[];
    dealerCounts?: number[];
    ai?: any;
    countRejectsDealer?: boolean;
    accounts?: typeof ACCOUNTS;
  } = {},
): Spec {
  let runSeq = 0;
  const accounts = opts.accounts ?? ACCOUNTS;
  const prisma: any = {
    staffAccount: {
      // mock 按 where.scope.in 过滤（与真实 Prisma 行为一致）——扇出过滤本身是被测行为
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }: any) =>
          accounts.filter((a) => !where?.scope?.in || where.scope.in.includes(a.scope)),
        ),
    },
    copilotTask: {
      count: makeScopeAwareCount(
        opts.storeCounts ?? [3, 1, 2, 1],
        opts.dealerCounts ?? [7, 2, 4, 1],
      ),
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        const s = JSON.stringify(where);
        // 逾期明细与催办窗口查询；DEALER 范围（无本人键）可注入取数失败（隔离验收）——
        // STORE where 内嵌辖区键（无主本店任务子句），须先排除本人形状
        const isDealerShape = !s.includes('"staffAccountId"');
        if (
          opts.countRejectsDealer &&
          isDealerShape &&
          (s.includes('"dealerExternalId"') || s.includes('"dealerPath"'))
        ) {
          throw new Error('DEALER 取数爆炸');
        }
        return [];
      }),
    },
    agentRun: {
      create: vi.fn().mockImplementation(async () => ({ id: `run_${++runSeq}` })),
      update: vi.fn().mockResolvedValue({}),
    },
    staffAgentRun: { create: vi.fn().mockResolvedValue({ id: 'sar_1' }) },
  };
  const tasks: any = {
    stats: vi.fn().mockResolvedValue({
      summary: {
        type: 'people',
        title: '按门店汇总',
        done: 2,
        total: 5,
        foot: '',
        rows: [{ name: '一号店', todo: 3, done: 2, pct: 40 }],
      },
      monthly: {},
    }),
  };
  const ai = opts.ai ?? vi.fn().mockResolvedValue({ text: 'AI 日报正文', degraded: false });
  const emitter: any = { emit: vi.fn() };
  const service = new StaffDailyReportService(
    prisma,
    tasks,
    { generate: ai } as unknown as StaffAiTextService,
    emitter,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, prisma, tasks, ai, emitter };
}

describe('StaffDailyReportService 扇出', () => {
  it('STORE+DEALER 各生成一条子 run（含本人范围数字），美导(SELF)不收且无运行记录', async () => {
    const { service, prisma, emitter } = makeSpec();
    const out = (await service.generateForRun('staff-daily-report')) as any;

    // 扇出目标：isActive 且 scope∈{DEALER,STORE}——SELF 美导不收
    expect(prisma.staffAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true, scope: { in: ['DEALER', 'STORE'] } },
      }),
    );
    // 2 条子 run（父 run 是 dispatcher 的审计壳，不在本服务内）
    expect(prisma.agentRun.create).toHaveBeenCalledTimes(2);
    expect(prisma.agentRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          triggerId: 'staff-daily-report',
          action: 'STAFF_DAILY_REPORT',
          status: 'RUNNING',
        }),
      }),
    );
    // 聚合：generated=2，逐人带 runId 定位（推送 listener 用）
    expect(out.generated).toBe(2);
    expect(out.degraded).toBe(0);
    expect(out.failed).toBe(0);
    expect(out.persons.map((p: any) => p.name).sort()).toEqual(['店长甲', '经销商乙']);
    // 各含本人范围数字：STORE 队列 [3,1,2,1]、DEALER 队列 [7,2,4,1]（count 按 where 分形喂回）
    const updates = prisma.agentRun.update.mock.calls.map((c: any[]) => c[0]);
    const outputs = updates.map((u: any) => u.data.output) as Array<any>;
    const byPerson = new Map(outputs.map((o: any) => [o.person.name, o]));
    expect(byPerson.get('店长甲')?.counts).toEqual({ todo: 3, done: 1, overdue: 2, urgent: 1 });
    expect(byPerson.get('经销商乙')?.counts).toEqual({ todo: 7, done: 2, overdue: 4, urgent: 1 });
    // 子 run 终态 SUCCEEDED + 逐人事件 2 次
    for (const u of updates) {
      expect(u.data.status).toBe('SUCCEEDED');
    }
    expect(emitter.emit).toHaveBeenCalledTimes(2);
    expect(emitter.emit.mock.calls.every((c: any[]) => c[0] === STAFF_DAILY_REPORT_READY)).toBe(
      true,
    );
  });

  it('范围红线：取数 where 按 StaffIdentity 服务端解析（STORE 含本人键 / DEALER 含辖区键），无范围入参', async () => {
    const { service, prisma } = makeSpec();
    await service.generateForRun('staff-daily-report');
    const countWheres = prisma.copilotTask.count.mock.calls.map((c: any[]) => c[0].where);
    const strings = countWheres.map((w: any) => JSON.stringify(w));
    // 每人 4 个 count；共 8 次，其中 4 次命中 STORE 本人形状、4 次命中 DEALER 辖区形状
    // （STORE where 内嵌辖区键——无主本店任务子句，DEALER 形状以「无本人键」为准）
    const storeShape = strings.filter((s) => s.includes('"staffAccountId":"acct_store"')).length;
    const dealerShape = strings.filter(
      (s) => !s.includes('"staffAccountId"') && s.includes('"dealerExternalId"'),
    ).length;
    expect(storeShape).toBe(4);
    expect(dealerShape).toBe(4);
    // 范围恒带 STAFFAPP surface（存量企微侧栏任务不混入）
    expect(strings.every((s) => s.includes('STAFFAPP'))).toBe(true);
  });

  it('单人失败隔离：一人取数抛错 → FAILED 子 run，另一人仍生成', async () => {
    const { service, prisma } = makeSpec({ countRejectsDealer: true });
    const out = (await service.generateForRun('staff-daily-report')) as any;

    expect(out.generated).toBe(1);
    expect(out.failed).toBe(1);
    // 失败者落 FAILED 子 run（审计单行——终态回写在原 run 上，成功者 SUCCEEDED）
    const updates = prisma.agentRun.update.mock.calls.map((c: any[]) => c[0]);
    expect(updates.some((u: any) => u.data.status === 'SUCCEEDED')).toBe(true);
    const failedUpdate = updates.find((u: any) => u.data.status === 'FAILED');
    expect(failedUpdate).toBeTruthy();
    expect(failedUpdate.data.error).toContain('经销商乙');
    // 失败不产生第二条 FAILED 行
    expect(
      prisma.agentRun.create.mock.calls.filter((c: any[]) => c[0].data.status === 'FAILED').length,
    ).toBe(0);
  });

  it('手机号红线：账号行带 phone，也不进 LLM userContent / 事件载荷 / AgentRun output', async () => {
    const aiUserContents: string[] = [];
    const ai = vi.fn(async (opts: any) => {
      aiUserContents.push(opts.userContent);
      return { text: 'AI 日报正文', degraded: false };
    });
    const { service, emitter, prisma } = makeSpec({ ai });
    await service.generateForRun('staff-daily-report');

    expect(aiUserContents).toHaveLength(2);
    expect(aiUserContents.join('\n')).not.toContain('13800001111');
    expect(aiUserContents.join('\n')).not.toContain('13800002222');
    const emitted = emitter.emit.mock.calls.map((c: any[]) => JSON.stringify(c[1])).join('\n');
    expect(emitted.includes('13800001111')).toBe(false);
    expect(emitted.includes('13800002222')).toBe(false);
    const outputStr = prisma.agentRun.update.mock.calls
      .map((c: any[]) => JSON.stringify(c[0].data.output))
      .join('\n');
    expect(outputStr.includes('13800001111')).toBe(false);
  });
});

describe('StaffDailyReportService 模板兜底（C.3，真实 StaffAiTextService 降级链）', () => {
  function makeRealAiSpec() {
    const prisma: any = {
      staffAccount: { findMany: vi.fn().mockResolvedValue([ACCOUNTS[0]]) },
      copilotTask: {
        count: makeScopeAwareCount([3, 1, 2, 1], [7, 2, 4, 1]),
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentRun: {
        create: vi.fn().mockImplementation(async () => ({ id: 'run_1' })),
        update: vi.fn().mockResolvedValue({}),
      },
      staffAgentRun: { create: vi.fn().mockResolvedValue({ id: 'sar_1' }) },
    };
    const tasks = new StaffTasksService(
      prisma,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    // stats 走 mock（本测试只验证 AI 降级链），scope 查询走上面的 prisma mock
    (tasks as any).stats = vi.fn().mockResolvedValue({
      summary: { type: 'self', title: '我的任务', done: 1, total: 4, foot: '', rows: [] },
      monthly: {},
    });
    const agentResolver: any = {
      // 场景未配置/停用 → enabled=false → DEGRADED 模板兜底（不调 LLM）
      resolve: vi.fn().mockResolvedValue({ enabled: false }),
    };
    const llmClient: any = { chat: vi.fn(), isConfigured: vi.fn(() => false) };
    const audit = new StaffAgentAuditService(prisma);
    const ai = new StaffAiTextService(agentResolver, llmClient, audit);
    const emitter: any = { emit: vi.fn() };
    const service = new StaffDailyReportService(prisma, tasks, ai, emitter);
    (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    return { service, prisma, emitter };
  }

  it('模型未启用 → narrative=模板含数字 + degraded=true + staff_agent_runs 审计 status=DEGRADED', async () => {
    const { service, prisma, emitter } = makeRealAiSpec();
    const out = (await service.generateForRun('staff-daily-report')) as any;

    expect(out.degraded).toBe(1);
    const output = prisma.agentRun.update.mock.calls[0][0].data.output;
    expect(output.degraded).toBe(true);
    // 模板文案含数字（STORE 队列 todo=3 done=1 overdue=2 urgent=1）
    expect(output.narrative).toContain('待办 3 件');
    expect(output.narrative).toContain('完成 1 件');
    expect(output.narrative).toContain('逾期 2');
    expect(output.narrative).toContain('紧急 1');
    // AgentRun 审计壳状态仍是 SUCCEEDED（degraded 表达在 output.degraded；枚举不加值）
    expect(prisma.agentRun.update.mock.calls[0][0].data.status).toBe('SUCCEEDED');
    // staff_agent_runs 审计：sceneKey=staff_daily_report、status=DEGRADED
    expect(prisma.staffAgentRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sceneKey: 'staff_daily_report',
          status: 'DEGRADED',
          staffAccountId: 'acct_store',
        }),
      }),
    );
    // 降级模板照发（生成≠推送；推送由 listener 决定）
    expect(emitter.emit).toHaveBeenCalledTimes(1);
  });
});
