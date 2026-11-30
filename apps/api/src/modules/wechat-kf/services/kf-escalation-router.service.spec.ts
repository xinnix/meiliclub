import { afterEach, describe, expect, it, vi } from 'vitest';
import { KfEscalationRouterService } from './kf-escalation-router.service';

/**
 * 升级转接路由语义：
 * - 分流（advisor-assignment-plan §3.6 按目标分）：首位候选为归属顾问（OWNER）→ NOTIFY
 *   知会模式（不调 trans、state 保持 1、AI 继续服务，不做接待状态过滤）；其余 → TRANSFER 真转
 * - 客户已删除好友（metadata.lostExternalAt 流失标记）→ 跳过 OWNER（好友关系已解除，回落
 *   SKILLS/DEFAULT/POOL）；回流（再加好友）清标记后归属路由自动恢复
 * - TRANSFER 选人流水线：owner → skills（按意图关键词）→ 默认人 → 在线接待人员兜底（servicer_list
 *   status=0，2026-11-20 补候选链与接待列表脱节）→ 待接入池，全程经接待状态过滤
 * - trans：指定人失败降级 trans(2)；全程不 throw
 * - dispatchHandoff：摘要失败降级无摘要、任务照建、NOTIFY 与 TRANSFER 指定人成功均通知，整体不抛
 */

const EMP_OWNER = {
  id: 'emp_owner',
  name: '归属销售',
  wecomUserid: 'zhang_owner',
  isActive: true,
  skills: null as string | null,
};
const EMP_SKILL = {
  id: 'emp_skill',
  name: '售后顾问',
  wecomUserid: 'li_skill',
  isActive: true,
  skills: '售后,退换货',
};

function createService(
  opts: {
    contact?: any;
    ownerEmployee?: any;
    skillEmployees?: any[];
    defaultEmployee?: any;
    servicerList?: Array<{ userid: string; status: number }> | Error;
    settingsMap?: Record<string, string | undefined>;
    llmContent?: string;
    llmError?: Error;
    createTaskError?: Error;
    /** Redis 挽留标记是否可写（false = 标记已存在，第二次触发）；undefined = 首次可写 */
    redisRetain?: boolean;
    /** 客户已删除好友（metadata.lostExternalAt 流失标记存在） */
    contactLost?: boolean;
  } = {},
) {
  const prisma = {
    conversationSession: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    contact: {
      findUnique: vi.fn().mockImplementation(({ select }: any) => {
        if (select?.nickname !== undefined || select?.tags !== undefined) {
          return Promise.resolve(opts.contact ?? { nickname: '王客户', tags: [] });
        }
        return Promise.resolve(
          opts.contact === undefined
            ? {
                id: 'contact1',
                ownerEmployeeId: opts.ownerEmployee?.id ?? null,
                owner: opts.ownerEmployee ?? null,
                metadata: opts.contactLost ? { lostExternalAt: '2026-10-01T00:00:00.000Z' } : null,
              }
            : opts.contact,
        );
      }),
    },
    employee: {
      findMany: vi.fn().mockResolvedValue(opts.skillEmployees ?? []),
      findUnique: vi.fn().mockResolvedValue(opts.defaultEmployee ?? null),
    },
  };
  const kfApiService = {
    getKfServicerList: vi
      .fn()
      .mockImplementation(() =>
        opts.servicerList instanceof Error
          ? Promise.reject(opts.servicerList)
          : Promise.resolve(opts.servicerList ?? []),
      ),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    humanServicerUserid: 'servicer_default',
  };
  const settingsMap: Record<string, string | undefined> = {
    WX_WORK_CORP_ID: 'ww1',
    WX_WORK_SECRET: 'secret1',
    WX_WORK_AGENT_ID: '1000002',
    SIDEBAR_EXTERNAL_URL: 'https://meiliclub.example.com/sidebar/',
    ...opts.settingsMap,
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  const redis = {
    setIfAbsent: vi.fn().mockResolvedValue(opts.redisRetain !== false),
  };
  const wecomApiService = {
    getAccessToken: vi.fn().mockResolvedValue('token1'),
    sendMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const taskService = {
    createTask: vi
      .fn()
      .mockImplementation(() =>
        opts.createTaskError
          ? Promise.reject(opts.createTaskError)
          : Promise.resolve({ id: 'task1' }),
      ),
  };
  const agentResolver = {
    resolve: vi.fn().mockResolvedValue({
      enabled: true,
      apiUrl: 'https://llm.example',
      apiKey: 'key1',
      model: 'test-model',
      temperature: null,
      thinkingParam: undefined,
      personaPrompt: undefined,
    }),
  };
  const llmClient = {
    chatJson: vi
      .fn()
      .mockImplementation(() =>
        opts.llmError
          ? Promise.reject(opts.llmError)
          : Promise.resolve(
              opts.llmContent ??
                '{"customerDemand":"想退货","aiAnswered":"已说明政策","emotion":"着急","keyMemory":["买过洁面"],"suggestedAction":"优先处理退款"}',
            ),
      ),
  };

  const service = new KfEscalationRouterService(
    prisma as any,
    settings as any,
    kfApiService as any,
    wecomApiService as any,
    taskService as any,
    agentResolver as any,
    llmClient as any,
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory
    redis as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    service,
    prisma,
    kfApiService,
    wecomApiService,
    taskService,
    agentResolver,
    llmClient,
    redis,
  };
}

const run = (
  svc: KfEscalationRouterService,
  intent = 'AFTERSALE',
  opts?: { forceTransfer?: boolean; sessionId?: string },
) => svc['transferToHuman']('wk', 'wo', 'contact1', intent as any, opts);

describe('KfEscalationRouterService.transferToHuman 选人流水线', () => {
  afterEach(() => vi.restoreAllMocks());

  it('首位候选为归属销售 → 知会模式 NOTIFY：不调 trans，state 保持 1（AI 继续服务）', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: EMP_OWNER,
      skillEmployees: [EMP_SKILL],
      servicerList: [{ userid: 'zhang_owner', status: 0 }],
    });
    const { target, transOk, transState, transCode } = await run(service);

    expect(target.mode).toBe('NOTIFY');
    expect(target.reason).toBe('OWNER');
    expect(target.servicerUserid).toBe('zhang_owner');
    expect(target.employee?.id).toBe('emp_owner');
    expect(transOk).toBe(false);
    expect(transState).toBe(1);
    expect(transCode).toBeUndefined();
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('归属销售不在 KF 接待列表 → 仍知会（销售非客服，知会模式不做接待状态过滤）', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: [], // 归属销售不在接待列表——真转会落空，知会不受影响
    });
    const { target } = await run(service);

    expect(target.mode).toBe('NOTIFY');
    expect(target.servicerUserid).toBe('zhang_owner');
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('首位 SKILLS（无 OWNER）→ TRANSFER 真转（知会仅限归属顾问）', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [EMP_SKILL],
      servicerList: [{ userid: 'li_skill', status: 0 }],
    });
    const { target, transOk, transState } = await run(service);

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('SKILLS');
    expect(transOk).toBe(true);
    expect(transState).toBe(3);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3, 'li_skill');
  });

  it('CONSULT 意图首位 OWNER → 同样知会（分流按目标不按意图，售后强制除外）', async () => {
    const { service } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: [{ userid: 'zhang_owner', status: 0 }],
    });
    const { target } = await run(service, 'CONSULT');

    expect(target.mode).toBe('NOTIFY');
  });

  it('KF_AFTERSALE_TRANSFER=true 且 AFTERSALE 意图 → 强制 TRANSFER（首位 OWNER 也不知会）', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: [{ userid: 'zhang_owner', status: 0 }],
      settingsMap: { KF_AFTERSALE_TRANSFER: 'true' },
    });
    const { target, transOk, transState } = await run(service);

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('OWNER');
    expect(transOk).toBe(true);
    expect(transState).toBe(3);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3, 'zhang_owner');
  });

  it('forceTransfer（合规拦截）→ 跳过知会分流：首位 OWNER 也真转接待', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: [{ userid: 'zhang_owner', status: 0 }],
    });
    const { target, transOk } = await run(service, 'CONSULT', { forceTransfer: true });

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('OWNER');
    expect(transOk).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3, 'zhang_owner');
  });

  it('归属销售 isActive=false → 跳过，skills 命中「售后」→ SKILLS（sort 序取首）', async () => {
    const { service } = createService({
      ownerEmployee: { ...EMP_OWNER, isActive: false },
      skillEmployees: [EMP_SKILL],
      servicerList: [{ userid: 'li_skill', status: 0 }],
    });
    const { target } = await run(service);

    expect(target.reason).toBe('SKILLS');
    expect(target.servicerUserid).toBe('li_skill');
  });

  it('客户已删除好友（lostExternalAt）→ 跳过 OWNER 不知会原顾问，skills 命中 → SKILLS TRANSFER', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: { ...EMP_OWNER },
      skillEmployees: [EMP_SKILL],
      contactLost: true,
      servicerList: [{ userid: 'li_skill', status: 0 }],
    });
    const { target, transOk } = await run(service);

    expect(target.reason).toBe('SKILLS');
    expect(target.mode).toBe('TRANSFER');
    expect(target.servicerUserid).toBe('li_skill');
    expect(transOk).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3, 'li_skill');
  });

  it('客户已删除好友 + 无技能命中 → 回落默认配置人（DEFAULT），不走知会', async () => {
    const { service } = createService({
      ownerEmployee: { ...EMP_OWNER },
      contactLost: true,
      skillEmployees: [],
      defaultEmployee: { id: 'emp_default', name: '默认接待', wecomUserid: 'servicer_default' },
      servicerList: [{ userid: 'servicer_default', status: 0 }],
    });
    const { target } = await run(service);

    expect(target.reason).toBe('DEFAULT');
    expect(target.mode).toBe('TRANSFER');
  });

  it('无归属 + 无技能命中 → 默认配置人（DEFAULT），Employee 表可查则任务可派单', async () => {
    const { service } = createService({
      skillEmployees: [],
      defaultEmployee: { id: 'emp_default', name: '默认接待', wecomUserid: 'servicer_default' },
      servicerList: [{ userid: 'servicer_default', status: 0 }],
    });
    const { target } = await run(service);

    expect(target.reason).toBe('DEFAULT');
    expect(target.servicerUserid).toBe('servicer_default');
    expect(target.employee?.id).toBe('emp_default');
  });

  it('默认人停止接待（status=1）→ POOL 回落 trans(2)，活码仍指向默认人', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
    });
    const { target, transOk, transState } = await run(service);

    expect(target.reason).toBe('POOL');
    expect(target.poolFallback).toBe(true);
    expect(target.memberUserid).toBe('servicer_default');
    expect(transOk).toBe(true);
    expect(transState).toBe(2);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 2);
  });

  it('候选全灭但接待列表有在线者 → 兜底转在线接待人员 trans(3)（不落池/不挽留，2026-11-20）', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [
        { userid: 'servicer_offline', status: 1 },
        { userid: 'servicer_online', status: 0 },
      ],
    });
    const { target, transOk, transState } = await run(service, 'AFTERSALE', {
      sessionId: 'sess1',
    });

    expect(target.reason).toBe('SERVICER');
    expect(target.servicerUserid).toBe('servicer_online');
    expect(target.memberUserid).toBe('servicer_online');
    expect(target.employee).toBeNull();
    expect(target.poolFallback).toBe(false);
    expect(target.mode).toBe('TRANSFER');
    expect(transOk).toBe(true);
    expect(transState).toBe(3);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3, 'servicer_online');
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalledWith('wk', 'wo', 2);
  });

  it('兜底转在线接待人员 trans(3) 失败 → 降级 trans(2) 待接入池', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_online', status: 0 }],
    });
    kfApiService.transKfServiceState
      .mockRejectedValueOnce(new Error('95014 not activated'))
      .mockResolvedValueOnce({});

    const { target, transOk, transState } = await run(service, 'AFTERSALE', {
      sessionId: 'sess1',
    });

    expect(target.reason).toBe('POOL');
    expect(target.servicerUserid).toBeNull();
    expect(transOk).toBe(true);
    expect(transState).toBe(2);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 2);
  });

  it('POOL 回落 + 首次（Redis NX 成功）→ RETAIN 挽留：不调 trans，state 保持 1', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
    });
    const { target, transOk, transState } = await run(service, 'AFTERSALE', {
      sessionId: 'sess1',
    });

    expect(target.mode).toBe('RETAIN');
    expect(target.reason).toBe('POOL');
    expect(transOk).toBe(false);
    expect(transState).toBe(1);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('POOL 回落 + 24h 内第二次（Redis NX 失败）→ 真转 trans(2) 排队', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
      redisRetain: false,
    });
    const { target, transOk, transState } = await run(service, 'AFTERSALE', {
      sessionId: 'sess1',
    });

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('POOL');
    expect(transOk).toBe(true);
    expect(transState).toBe(2);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 2);
  });

  it('KF_POOL_RETAIN_ENABLED=false → 关闭挽留，POOL 直接真转', async () => {
    const { service, kfApiService } = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
      settingsMap: { KF_POOL_RETAIN_ENABLED: 'false' },
    });
    const { target } = await run(service, 'AFTERSALE', { sessionId: 'sess1' });

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('POOL');
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 2);
  });

  it('forceTransfer / 售后强制真转 → 不挽留（POOL 回落直接 trans(2)）', async () => {
    const forcedCtx = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
    });
    const forced = await run(forcedCtx.service, 'AFTERSALE', {
      forceTransfer: true,
      sessionId: 'sess1',
    });
    expect(forced.target.mode).toBe('TRANSFER');
    expect(forced.transOk).toBe(true);

    const aftersaleCtx = createService({
      skillEmployees: [],
      servicerList: [{ userid: 'servicer_default', status: 1 }],
      settingsMap: { KF_AFTERSALE_TRANSFER: 'true' },
    });
    const aftersale = await run(aftersaleCtx.service, 'AFTERSALE', { sessionId: 'sess1' });
    expect(aftersale.target.mode).toBe('TRANSFER');
    expect(aftersale.transOk).toBe(true);
  });

  it('forceTransfer + 接待列表拉取失败 → 跳过状态过滤盲转首个候选（owner）', async () => {
    const { service } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: new Error('network'),
    });
    const { target } = await run(service, 'AFTERSALE', { forceTransfer: true });

    expect(target.mode).toBe('TRANSFER');
    expect(target.reason).toBe('OWNER');
    expect(target.servicerUserid).toBe('zhang_owner');
  });

  it('forceTransfer 指定人 trans(3) 失败 → 降级 trans(2) 待接入池', async () => {
    const { service, kfApiService } = createService({
      ownerEmployee: EMP_OWNER,
      servicerList: [{ userid: 'zhang_owner', status: 0 }],
    });
    kfApiService.transKfServiceState
      .mockRejectedValueOnce(new Error('95014 not activated'))
      .mockResolvedValueOnce({});

    const { target, transOk, transState } = await run(service, 'AFTERSALE', {
      forceTransfer: true,
    });

    expect(transOk).toBe(true);
    expect(transState).toBe(2);
    expect(target.reason).toBe('POOL');
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 2);
  });

  it('skills 容错：中英文逗号/顿号/空白混排均可命中', async () => {
    const { service } = createService({
      skillEmployees: [{ ...EMP_SKILL, skills: ' 高客单 ，、售后 ；换货 ' }],
      servicerList: [{ userid: 'li_skill', status: 0 }],
    });
    const { target } = await run(service);

    expect(target.reason).toBe('SKILLS');
  });

  it('UNKNOWN/CONSULT 无技能关键词 → 不触发 SKILLS 候选', async () => {
    const { service, prisma } = createService({
      skillEmployees: [EMP_SKILL],
      servicerList: [
        { userid: 'li_skill', status: 0 },
        { userid: 'servicer_default', status: 0 },
      ],
    });
    const { target } = await run(service, 'UNKNOWN');

    expect(target.reason).toBe('DEFAULT');
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });
});

describe('KfEscalationRouterService.dispatchHandoff 异步接力', () => {
  const CTX = {
    openKfId: 'wk',
    externalUserId: 'wo',
    sessionId: 'session1',
    sessionResetAt: new Date(1700000000000),
    contactId: 'contact1',
    recentMessages: [{ role: 'user' as const, content: '我要退货' }],
    routeIntent: 'AFTERSALE' as const,
    escalationReason: '意图识别: AFTERSALE',
    intentLevel: 'LOW',
    target: {
      servicerUserid: 'zhang_owner',
      memberUserid: 'zhang_owner',
      employee: { id: 'emp_owner', name: '归属销售', wecomUserid: 'zhang_owner' },
      reason: 'OWNER' as const,
      poolFallback: false,
    },
    transOk: true,
    transState: 3,
  };

  afterEach(() => vi.restoreAllMocks());

  it('LLM 正常 → 任务 payload 含五字段摘要，通知为 textcard（分类 title + 摘要 desc + 交接深链）', async () => {
    const { service, taskService, wecomApiService } = createService({});
    await service['dispatchHandoff'](CTX as any);

    const input = taskService.createTask.mock.calls[0][0];
    expect(input.taskType).toBe('ESCALATION');
    expect(input.sourceType).toBe('KF_ESCALATION');
    expect(input.sourceId).toBe(`session1:${CTX.sessionResetAt.getTime()}`);
    expect(input.assigneeId).toBe('emp_owner');
    expect(input.payload.summary.customerDemand).toBe('想退货');
    expect(input.payload.sessionKey).toBe('wk:wo');

    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.touser).toBe('zhang_owner');
    expect(sent.agentid).toBe(1000002);
    expect(sent.msgtype).toBe('textcard');
    expect(sent.textcard.title).toContain('王客户');
    expect(sent.textcard.title).toContain('专属顾问'); // OWNER 分类标签
    expect(sent.textcard.description).toContain('想退货');
    expect(sent.textcard.url).toBe(
      'https://meiliclub.example.com/sidebar/#/handoff?externalUserId=wo&auto=1',
    );
    expect(sent.textcard.btntxt).toBe('查看交接');
  });

  it('LLM 失败 → 任务照建（无 summary 键），通知描述降级无摘要文案', async () => {
    const { service, taskService, wecomApiService } = createService({
      llmError: new Error('timeout'),
    });
    await service['dispatchHandoff'](CTX as any);

    const input = taskService.createTask.mock.calls[0][0];
    expect(input.payload.summary).toBeUndefined();
    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.textcard.description).not.toContain('想退货');
    expect(sent.textcard.description).toContain('升级原因');
  });

  it('SIDEBAR_EXTERNAL_URL 未配置 → 降级纯文本通知（text 路径回归）', async () => {
    const { service, wecomApiService } = createService({
      settingsMap: { SIDEBAR_EXTERNAL_URL: undefined },
    });
    await service['dispatchHandoff'](CTX as any);

    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.msgtype).toBe('text');
    expect(sent.text.content).toContain('王客户');
    expect(sent.text.content).toContain('升级原因');
  });

  it('超长昵称/摘要 → title/description 按 UTF-8 字节上限安全截断', async () => {
    const { service, wecomApiService } = createService({
      contact: { nickname: '长'.repeat(200), tags: [] },
    });
    await service['dispatchHandoff'](CTX as any);

    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(Buffer.byteLength(sent.textcard.title, 'utf8')).toBeLessThanOrEqual(128);
    expect(Buffer.byteLength(sent.textcard.description, 'utf8')).toBeLessThanOrEqual(512);
  });

  it('分类标签：SKILLS+AFTERSALE → title 含「售后专员」；DEFAULT → title 含「客服」', async () => {
    const skillsCtx = {
      ...CTX,
      target: { ...CTX.target, servicerUserid: 'li_skill', reason: 'SKILLS' as const },
    };
    const { service: svc1, wecomApiService: api1 } = createService({});
    await svc1['dispatchHandoff'](skillsCtx as any);
    expect(api1.sendMessage.mock.calls[0][1].textcard.title).toContain('售后专员');

    const defaultCtx = { ...CTX, target: { ...CTX.target, reason: 'DEFAULT' as const } };
    const { service: svc2, wecomApiService: api2 } = createService({});
    await svc2['dispatchHandoff'](defaultCtx as any);
    expect(api2.sendMessage.mock.calls[0][1].textcard.title).toContain('客服');
  });

  it('自定义模板含 {{category}} → 卡片描述中被替换', async () => {
    const { service, wecomApiService } = createService({
      settingsMap: {
        KF_ESCALATION_NOTIFY_TEMPLATE: '客户{{nickname}}（{{category}}）升级：{{reason}}',
      },
    });
    await service['dispatchHandoff'](CTX as any);

    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.textcard.description).toBe('客户王客户（专属顾问）升级：意图识别: AFTERSALE');
  });

  it('客户画像注入：contact.profileSummary 有值 → 交接 LLM user JSON 含 profile；无值 → 不含该字段', async () => {
    const { service, llmClient } = createService({
      contact: { nickname: '王客户', tags: [], profileSummary: '她偏好温和配方；对酒精成分过敏。' },
    });
    await service['dispatchHandoff'](CTX as any);
    const userContent = JSON.parse(llmClient.chatJson.mock.calls[0][0].messages[1].content);
    expect(userContent.profile).toBe('她偏好温和配方；对酒精成分过敏。');

    const { service: svc2, llmClient: llm2 } = createService({});
    await svc2['dispatchHandoff'](CTX as any);
    const userContent2 = JSON.parse(llm2.chatJson.mock.calls[0][0].messages[1].content);
    expect(userContent2.profile).toBeUndefined();
  });

  it('开关 false → 建任务但不发应用消息', async () => {
    const { service, taskService, wecomApiService } = createService({
      settingsMap: { KF_ESCALATION_NOTIFY_ENABLED: 'false' },
    });
    await service['dispatchHandoff'](CTX as any);

    expect(taskService.createTask).toHaveBeenCalled();
    expect(wecomApiService.sendMessage).not.toHaveBeenCalled();
  });

  it('NOTIFY 知会 target（transOk=false/transState=1）→ 照发通知，payload.mode=NOTIFY，任务标题「AI 顾问知会」', async () => {
    const { service, taskService, wecomApiService } = createService({});
    await service['dispatchHandoff']({
      ...CTX,
      target: { ...CTX.target, mode: 'NOTIFY' as const },
      transOk: false,
      transState: 1,
    } as any);

    const input = taskService.createTask.mock.calls[0][0];
    expect(input.title).toBe('AI 顾问知会');
    expect(input.payload.mode).toBe('NOTIFY');
    expect(input.assigneeId).toBe('emp_owner');
    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.msgtype).toBe('textcard');
    expect(sent.textcard.title).toContain('AI知会');
    expect(sent.textcard.title).toContain('需您跟进');
  });

  it('纯文本降级 + NOTIFY → 首行为顾问知会文案（非「已转接给您」）', async () => {
    const { service, wecomApiService } = createService({
      settingsMap: { SIDEBAR_EXTERNAL_URL: undefined },
    });
    await service['dispatchHandoff']({
      ...CTX,
      target: { ...CTX.target, mode: 'NOTIFY' as const },
      transOk: false,
      transState: 1,
    } as any);

    const sent = wecomApiService.sendMessage.mock.calls[0][1];
    expect(sent.msgtype).toBe('text');
    expect(sent.text.content).toContain('顾问知会');
    expect(sent.text.content).toContain('AI 继续接待中');
    expect(sent.text.content).not.toContain('已转接给您');
  });

  it('POOL 回落（transState=2）→ 不发通知（无目标）', async () => {
    const { service, wecomApiService } = createService({});
    await service['dispatchHandoff']({
      ...CTX,
      target: { ...CTX.target, servicerUserid: null, reason: 'POOL', poolFallback: true },
      transState: 2,
    } as any);

    expect(wecomApiService.sendMessage).not.toHaveBeenCalled();
  });

  it('sendMessage 失败 → 仅 warn 不抛（通知不炸主链路）', async () => {
    const { service, wecomApiService } = createService({});
    wecomApiService.sendMessage.mockRejectedValueOnce(new Error('not in scope'));

    await expect(service['dispatchHandoff'](CTX as any)).resolves.toBeUndefined();
  });

  it('建任务抛错（如客户档案缺失）→ 整体不抛', async () => {
    const { service } = createService({ createTaskError: new Error('not found') });

    await expect(service['dispatchHandoff'](CTX as any)).resolves.toBeUndefined();
  });
});
