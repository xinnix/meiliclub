import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';
import { KfReplyActionsService } from './kf-reply-actions.service';
import { KfPipelineInterpreter } from './kf-pipeline-interpreter.service';
import { KF_DEFAULT_PIPELINE_STEPS } from '@wesale/shared';

/**
 * 管线化等价性回放：同一批意图分发断言在「legacy 硬编码路径」与「pipeline 管线路径」
 * 两种模式下重放，出站副作用（发送/落库/状态收敛）必须一致。
 * 默认管线（KF_DEFAULT_PIPELINE_STEPS）= 硬编码流程逐字翻译；queryFix 默认关（不触达 LLM）。
 */

const SESSION = {
  id: 'session1',
  contactId: 'contact1',
  sessionKey: 'wk:wo',
  state: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  resetAt: null as Date | null,
  contact: { profileSummary: null },
};

const NORMAL_LLM = {
  reply: '好的',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
  references: [],
};

function createService(
  mode: 'legacy' | 'pipeline',
  opts: {
    route?: any;
    llmResponse?: any;
    existingCard?: boolean;
    settingsMap?: Record<string, string>;
    escalationResult?: { target?: any; transOk?: boolean; transState?: number };
  } = {},
) {
  const prisma: any = {
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue({ ...SESSION }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(opts.existingCard ? { id: 'sent' } : null),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([
        { role: 'user', content: '你好' },
        { role: 'user', content: '我要买保健茶' },
      ]),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'contact1', userId: 'user1' }),
    },
    // pipeline 模式下 interpreter 读取默认管线行；legacy 模式不会被调用
    agentPipeline: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          mode === 'pipeline'
            ? { enabled: true, version: 1, steps: { steps: KF_DEFAULT_PIPELINE_STEPS } }
            : null,
        ),
    },
  };
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: 1 }),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    sendText: vi.fn().mockResolvedValue({}),
    sendMiniProgram: vi.fn().mockResolvedValue({}),
    sendKfMessage: vi.fn().mockResolvedValue({}),
    humanServicerUserid: undefined,
  };
  const escalationRouter = {
    transferToHuman: vi.fn().mockResolvedValue({
      target: {
        servicerUserid: 'emp_zhang',
        memberUserid: 'emp_zhang',
        employee: { id: 'emp1', name: '张顾问', wecomUserid: 'emp_zhang' },
        reason: 'OWNER',
        poolFallback: false,
      },
      transOk: true,
      transState: 3,
      transCode: 'code_1',
      ...opts.escalationResult,
    }),
    dispatchHandoff: vi.fn().mockResolvedValue(undefined),
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
    KF_TOOLS_ENABLED: 'false', // 本 spec 聚焦编排等价，工具循环由 kf.tools-reply.spec 覆盖
    MINIAPP_APPID: 'wx123', // 产品卡/订单卡需要
    KF_PIPELINE_ENABLED: mode === 'pipeline' ? 'true' : undefined,
    ...opts.settingsMap,
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  const salesLlmService = {
    generateReply: vi
      .fn()
      .mockResolvedValue(opts.llmResponse ? { ...NORMAL_LLM, ...opts.llmResponse } : NORMAL_LLM),
    validateTransition: vi.fn((_c: string, s: string) => s),
    getFallbackResponse: vi.fn(),
  };
  const kfIntentService = {
    classify: vi.fn().mockResolvedValue(opts.route ?? { intent: 'CONSULT', confidence: 0.8 }),
  };
  const knowledge = { retrieve: vi.fn().mockResolvedValue([]), formatForPrompt: vi.fn(() => '') };
  const kfAgentService = { generateReplyWithTools: vi.fn() };

  // 真实动作层 + 真实执行器（共享同一批 mock，编排差异是唯一变量）
  const replyActions = new KfReplyActionsService(
    kfApiService as any,
    settings as any,
    prisma,
    null as any,
    null as any,
    escalationRouter as any,
    { createOrder: vi.fn() } as any,
    {} as any, // llmClient（产品简介：resolve 缺失走 try/catch 降级固定引导语）
    {} as any, // agentResolver
    {} as any, // compliance
  );
  (replyActions as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  (replyActions as any).resolveCardThumbMediaId = vi.fn().mockResolvedValue('thumb-media-id');

  const compliance = {
    isEnabled: () => true,
    fallbackReply: () => '合规兜底话术',
    check: () => ({ ok: true }) as const,
  };
  const interpreter = new KfPipelineInterpreter(
    prisma,
    settings as any,
    kfIntentService as any,
    { fixQuery: vi.fn() } as any, // queryFix 默认关，不触达
    knowledge as any,
    kfAgentService as any,
    salesLlmService as any,
    replyActions as any,
    kfApiService as any,
    compliance as any,
    { resolve: vi.fn().mockResolvedValue({ toolAllowlist: null }) } as any,
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory
    { get: vi.fn().mockResolvedValue(null), del: vi.fn().mockResolvedValue(undefined) } as any, // redisService（C2-1 回收接续标记）
    { execute: vi.fn() } as any,
  );
  (interpreter as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

  const complianceStub = {
    isEnabled: () => true,
    fallbackReply: () => '合规兜底话术',
    check: () => ({ ok: true }) as const,
  };
  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma,
    {
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
    } as any, // redisService（C2-1 回收接续标记）
    salesLlmService as any,
    knowledge as any,
    kfIntentService as any,
    kfAgentService as any,
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory（空记忆卡不注入）
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    replyActions as any,
    interpreter as any,
    complianceStub as any, // legacy 路径主回复会跑 check（stub 恒 ok）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, salesLlmService, kfIntentService, escalationRouter };
}

const run = (svc: WechatKfService) => svc['executeAutoReply']('wk', 'wo');

describe.each(['legacy', 'pipeline'] as const)('executeAutoReply 意图分发等价（%s）', (mode) => {
  afterEach(() => vi.restoreAllMocks());

  it('OFF_TOPIC：固定话术短路（不检索、不生成，会话状态不动）', async () => {
    const d = createService(mode, { route: { intent: 'OFF_TOPIC', confidence: 0.9 } });
    await run(d.service);

    expect(d.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      '这个问题超出了我的服务范围，您可以问问我们的产品和使用方法哦～',
    );
    expect(d.salesLlmService.generateReply).not.toHaveBeenCalled();
    expect(d.kfIntentService.classify).toHaveBeenCalledTimes(1);
    // 只落 OFF_TOPIC 消息；会话状态不动（仅 lastActiveAt）
    const created = d.prisma.conversationMessage.create.mock.calls.map((c: any) => c[0].data);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ routeIntent: 'OFF_TOPIC', aiConfidence: 0.9 });
    const updates = d.prisma.conversationSession.update.mock.calls.map((c: any) => c[0].data);
    expect(updates).toHaveLength(1);
    expect(updates[0].state).toBeUndefined();
  });

  it('SALES 命中商品：引导语 + 产品卡，直写 PRODUCT_MATCH', async () => {
    const d = createService(mode, {
      route: {
        intent: 'SALES',
        confidence: 0.9,
        product: { id: 'p1', name: '保健茶', slug: 'health-tea' },
      },
    });
    await run(d.service);

    expect(d.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      '为您找到了匹配的商品，点击卡片即可查看详情～',
    );
    expect(d.kfApiService.sendMiniProgram).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.objectContaining({ pagePath: 'pages/product/detail?slug=health-tea' }),
    );
    expect(d.salesLlmService.generateReply).not.toHaveBeenCalled();
    const updates = d.prisma.conversationSession.update.mock.calls.map((c: any) => c[0].data);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ state: 'PRODUCT_MATCH' });
  });

  it('SALES 已发过卡：落回生成全流程', async () => {
    const d = createService(mode, {
      route: {
        intent: 'SALES',
        confidence: 0.9,
        product: { id: 'p1', name: '保健茶', slug: 'health-tea' },
      },
      existingCard: true,
    });
    await run(d.service);

    expect(d.kfApiService.sendMiniProgram).not.toHaveBeenCalled();
    expect(d.salesLlmService.generateReply).toHaveBeenCalledTimes(1);
    expect(d.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', NORMAL_LLM.reply);
  });

  it('AFTERSALE：转人工 + ESCALATED 收敛 + 异步 handoff', async () => {
    const d = createService(mode, { route: { intent: 'AFTERSALE', confidence: 0.85 } });
    await run(d.service);

    expect(d.escalationRouter.transferToHuman).toHaveBeenCalledWith(
      'wk',
      'wo',
      'contact1',
      'AFTERSALE',
      { forceTransfer: false, sessionId: 'session1' },
    );
    // 转接话术凭 transCode 走 send_msg_on_event
    expect(d.kfApiService.sendText).not.toHaveBeenCalled();
    expect(d.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        routeIntent: 'AFTERSALE',
        escalationReason: '意图识别: AFTERSALE',
      }),
    });
    const updates = d.prisma.conversationSession.update.mock.calls.map((c: any) => c[0].data);
    expect(updates[0]).toMatchObject({ state: 'ESCALATED', servicerUserId: 'emp_zhang' });
    expect(d.prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact1' },
      data: { status: 'ESCALATED' },
    });
    expect(d.escalationRouter.dispatchHandoff).toHaveBeenCalledTimes(1);
    expect(d.salesLlmService.generateReply).not.toHaveBeenCalled();
  });

  it('CONSULT：知识检索 + 生成 + 落库 + 状态更新全链', async () => {
    const d = createService(mode, { route: { intent: 'CONSULT', confidence: 0.8 } });
    await run(d.service);

    expect(d.kfIntentService.classify).toHaveBeenCalledTimes(1);
    expect(d.salesLlmService.generateReply).toHaveBeenCalledTimes(1);
    expect(d.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', NORMAL_LLM.reply);
    expect(d.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        routeIntent: 'CONSULT',
        aiIntentLevel: 'LOW',
        aiConfidence: 0.9,
      }),
    });
    const updates = d.prisma.conversationSession.update.mock.calls.map((c: any) => c[0].data);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ state: 'NEEDS_DISCOVERY', intentLevel: 'LOW' });
  });

  it('生成层 escalateToHuman：转人工并短路（不再逼单）', async () => {
    const d = createService(mode, {
      route: { intent: 'CONSULT', confidence: 0.8 },
      llmResponse: { escalateToHuman: true, escalationReason: '客户要求人工' },
    });
    await run(d.service);

    expect(d.escalationRouter.transferToHuman).toHaveBeenCalledTimes(1);
    // 主回复经转接话术通道送达（sendText 不再单独发主回复）
    expect(d.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ escalationReason: '客户要求人工' }),
    });
    const updates = d.prisma.conversationSession.update.mock.calls.map((c: any) => c[0].data);
    expect(updates[0]).toMatchObject({ state: 'ESCALATED' });
  });
});
