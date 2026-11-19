import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * executeAutoReply 前置意图路由分发语义：
 * - OFF_TOPIC → 固定话术短路（不检索、不生成，会话状态不动）
 * - SALES → 引导语 + 产品卡（商品详情页 pagePath）；防重/未命中/客户消息无商品词汇证据落回生成
 * - AFTERSALE/UNKNOWN → trans(3) + 固定话术 + ESCALATED
 * - CONSULT / 开关关闭 / 分类降级 → 现有生成全流程（行为不变）
 */

const SESSION = {
  id: 'session1',
  contactId: 'contact1',
  sessionKey: 'wk:wo',
  state: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  resetAt: null as Date | null,
};

const NORMAL_LLM = {
  reply: '好的',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
};

function createService(
  opts: {
    route?: any;
    llmResponse?: any;
    existingCard?: boolean;
    turnCount?: number;
    settingsMap?: Record<string, string>;
    escalationResult?: { target?: any; transOk?: boolean; transState?: number };
    queryFixResult?: string;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ ...SESSION, turnCount: opts.turnCount ?? SESSION.turnCount }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(opts.existingCard ? { id: 'sent' } : null),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([
        // 生产 orderBy sendTime desc（最新在前）；kf.service 内部 reverse 转正序
        { role: 'user', content: '我要买洁面' },
        { role: 'user', content: '你好' },
      ]),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'contact1' }),
    },
  };
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: 1 }),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    sendText: vi.fn().mockResolvedValue({}),
    sendMiniProgram: vi.fn().mockResolvedValue({}),
    sendKfMessage: vi.fn().mockResolvedValue({}),
    // 未配置人工接待成员 → maybeSendContactCard 内跳过二维码引导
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
      ...opts.escalationResult,
    }),
    dispatchHandoff: vi.fn().mockResolvedValue(undefined),
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
    KF_TOOLS_ENABLED: 'false', // 本 spec 聚焦意图分发，工具循环由 kf.tools-reply.spec 覆盖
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
  const orderService = {
    createOrder: vi.fn().mockResolvedValue({ orderNo: 'NO1', product: { name: 'X' } }),
  };

  // 真实动作层（与主服务共享同一批 mock，保证分支断言仍打在 prisma/kfApi 桩上）
  const replyActions = new KfReplyActionsService(
    kfApiService as any,
    settings as any,
    prisma as any,
    {
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
    } as any, // redisService（C2-1 回收接续标记）
    null as any, // contactWayService（未配置人工接待成员，二维码引导内跳过）
    escalationRouter as any,
    orderService as any,
    {} as any, // llmClient / agentResolver / compliance（产品简介降级链不触发）
    {} as any,
    {} as any,
  );
  (replyActions as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  (replyActions as any).resolveCardThumbMediaId = vi.fn().mockResolvedValue('thumb-media-id');

  const complianceStub = {
    isEnabled: () => true,
    fallbackReply: () => '合规兜底话术',
    check: () => ({ ok: true }) as const,
  };
  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma as any,
    {
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
    } as any, // redisService（C2-1 回收接续标记）
    salesLlmService as any,
    knowledge as any,
    kfIntentService as any,
    null as any, // kfAgentService（工具循环，本 spec 走 KF_TOOLS_ENABLED 关闭路径不受影响）
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory（空记忆卡不注入）
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    replyActions as any,
    {
      fixQuery: vi.fn().mockResolvedValue(opts.queryFixResult ?? ''), // '' = 与原文相同，视为未改写
    } as any, // kfQueryFixService（原管线 queryFix 步骤的硬编码移植；gate 默认关不触达）
    complianceStub as any, // 主回复路径会跑 check（stub 恒 ok）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    service,
    kfApiService,
    prisma,
    salesLlmService,
    kfIntentService,
    knowledge,
    orderService,
    escalationRouter,
    kfQueryFixService: (service as any).kfQueryFixService,
  };
}

const run = (svc: WechatKfService) => svc['executeAutoReply']('wk', 'wo');

describe('executeAutoReply 前置意图路由分发', () => {
  afterEach(() => vi.restoreAllMocks());

  it('OFF_TOPIC：固定话术短路，不检索不生成，会话状态不动', async () => {
    const { service, kfApiService, prisma, kfIntentService, knowledge, salesLlmService } =
      createService({
        route: { intent: 'OFF_TOPIC', confidence: 0.7 },
        settingsMap: { KF_OFF_TOPIC_REPLY: '闲聊话术' },
      });
    await run(service);

    expect(kfIntentService.classify).toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '闲聊话术');
    expect(knowledge.retrieve).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();

    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('OFF_TOPIC');
    expect(msg.type).toBe('TEXT');
    const update = prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBeUndefined();
    expect(update.lastActiveAt).toBeInstanceOf(Date);
  });

  it('SALES：先引导语后产品卡（详情页 slug），不生成，会话推进 PRODUCT_MATCH', async () => {
    const { service, kfApiService, prisma, salesLlmService } = createService({
      route: {
        intent: 'SALES',
        confidence: 0.9,
        product: { id: 'p1', name: '洁面', slug: 'cleanser' },
      },
      settingsMap: { KF_PRODUCT_CARD_GUIDE: '看看这款', MINIAPP_APPID: 'wx123' },
    });
    await run(service);

    expect(salesLlmService.generateReply).not.toHaveBeenCalled();
    const sendOrder = kfApiService.sendText.mock.invocationCallOrder[0];
    const sendCard = kfApiService.sendMiniProgram.mock.invocationCallOrder[0];
    expect(sendOrder).toBeLessThan(sendCard);
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '看看这款');
    expect(kfApiService.sendMiniProgram).toHaveBeenCalledWith('wk', 'wo', {
      appid: 'wx123',
      title: '「洁面」点击查看详情',
      thumbMediaId: 'thumb-media-id',
      pagePath: 'pages/product/detail?slug=cleanser',
    });

    // 简介先行：TEXT（简介/降级引导语，harness 无 LLM 依赖 → 固定引导语）+ MINIPROGRAM（卡）两条落库
    const creates = prisma.conversationMessage.create.mock.calls.map((c: any) => c[0].data);
    expect(creates).toHaveLength(2);
    expect(creates[0].type).toBe('TEXT');
    expect(creates[0].content).toBe('看看这款');
    expect(creates[1].type).toBe('MINIPROGRAM');
    expect(creates[1].routeIntent).toBe('SALES');
    expect(creates[1].recommendedProductId).toBe('cleanser');
    const update = prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBe('PRODUCT_MATCH');
  });

  it('SALES 防重：本轮已发过产品卡 → 落回生成全流程，不二次发卡', async () => {
    const { service, kfApiService, salesLlmService } = createService({
      route: {
        intent: 'SALES',
        confidence: 0.9,
        product: { id: 'p1', name: '洁面', slug: 'cleanser' },
      },
      existingCard: true,
    });
    await run(service);

    expect(kfApiService.sendMiniProgram).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
  });

  it('SALES 未命中商品 → 落回生成全流程', async () => {
    const { service, kfApiService, salesLlmService } = createService({
      route: { intent: 'SALES', confidence: 0.9 },
    });
    await run(service);

    expect(kfApiService.sendMiniProgram).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
  });

  it('SALES 命中商品但客户消息无该商品词汇证据 → 落回生成（防替客户选品）', async () => {
    const { service, kfApiService, salesLlmService } = createService({
      route: {
        intent: 'SALES',
        confidence: 0.9,
        product: { id: 'p1', name: '修护面霜', slug: 'repair-cream' },
      },
    });
    await run(service);

    // 最近用户消息「我要买洁面」与「修护面霜」无词汇交集 → 不发卡
    expect(kfApiService.sendMiniProgram).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
  });

  it('AFTERSALE：智能选顾问转接 + 固定话术 + 消息与会话/联系人收敛 ESCALATED', async () => {
    const { service, kfApiService, prisma, salesLlmService, escalationRouter } = createService({
      route: { intent: 'AFTERSALE', confidence: 0.8 },
      settingsMap: { KF_ESCALATE_REPLY: '转接话术' },
    });
    await run(service);

    expect(escalationRouter.transferToHuman).toHaveBeenCalledWith(
      'wk',
      'wo',
      'contact1',
      'AFTERSALE',
      { forceTransfer: false, sessionId: 'session1' },
    );
    // 转接由 escalationRouter 执行（指定 servicer），kf.service 不再直调 transKfServiceState
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '转接话术');
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();

    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('AFTERSALE');
    expect(msg.escalationReason).toContain('AFTERSALE');
    expect(msg.internalNote).toContain('OWNER');
    const update = prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBe('ESCALATED');
    expect(update.servicerUserId).toBe('emp_zhang'); // 转接台账
    // 异步交接接力已派发（fire-and-forget）
    expect(escalationRouter.dispatchHandoff).toHaveBeenCalledTimes(1);
    const ctx = escalationRouter.dispatchHandoff.mock.calls[0][0];
    expect(ctx.contactId).toBe('contact1');
    expect(ctx.routeIntent).toBe('AFTERSALE');
    expect(ctx.target.servicerUserid).toBe('emp_zhang');
    expect(prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact1' },
      data: { status: 'ESCALATED' },
    });
  });

  it('POOL 回落（transOk=false/transState=2）→ 会话台账 servicerUserId 留空', async () => {
    const { service, prisma, escalationRouter } = createService({
      route: { intent: 'UNKNOWN', confidence: 0.6 },
      escalationResult: {
        target: {
          servicerUserid: null,
          memberUserid: 'emp_default',
          employee: null,
          reason: 'POOL',
          poolFallback: true,
        },
        transOk: true,
        transState: 2,
      },
    });
    await run(service);

    expect(escalationRouter.transferToHuman).toHaveBeenCalledWith(
      'wk',
      'wo',
      'contact1',
      'UNKNOWN',
      { forceTransfer: false, sessionId: 'session1' },
    );
    const update = prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBe('ESCALATED');
    expect(update.servicerUserId).toBeNull();
    const ctx = escalationRouter.dispatchHandoff.mock.calls[0][0];
    expect(ctx.target.reason).toBe('POOL');
  });

  it('意图路由开关 false → 跳过分类直接走生成（回退兼容）', async () => {
    const { service, kfIntentService, salesLlmService } = createService({
      settingsMap: { KF_INTENT_ROUTING_ENABLED: 'false' },
    });
    await run(service);

    expect(kfIntentService.classify).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
  });

  it('CONSULT 常规：检索 → 生成 → 持久化带 routeIntent（现有链路不变）', async () => {
    const { service, prisma, knowledge, salesLlmService } = createService({});
    await run(service);

    expect(knowledge.retrieve).toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('CONSULT');
    expect(msg.content).toBe('好的');
    expect(msg.aiIntentLevel).toBe('LOW');
  });

  it('KF_QUERY_FIX_ENABLED=true + CONSULT：检索 query 被改写（原管线 queryFix 能力的硬编码移植）', async () => {
    const { service, knowledge, kfQueryFixService } = createService({
      settingsMap: { KF_QUERY_FIX_ENABLED: 'true' },
      queryFixResult: '修护面霜 价格',
    });
    await run(service);

    // 最近用户消息「我要买洁面」被改写为独立检索 query，注入引擎检索
    expect(kfQueryFixService.fixQuery).toHaveBeenCalledTimes(1);
    expect(knowledge.retrieve).toHaveBeenCalledWith('修护面霜 价格');
  });

  it('KF_QUERY_FIX_ENABLED 未开：不改写（零行为，与移植前逐字节等价）', async () => {
    const { service, knowledge, kfQueryFixService } = createService({});
    await run(service);

    expect(kfQueryFixService.fixQuery).not.toHaveBeenCalled();
    expect(knowledge.retrieve).toHaveBeenCalledWith('我要买洁面');
  });

  it('KF_QUERY_FIX_ENABLED=true + OFF_TOPIC：短路话题不烧改写 LLM', async () => {
    const { service, knowledge, kfQueryFixService } = createService({
      route: { intent: 'OFF_TOPIC', confidence: 0.9 },
      settingsMap: { KF_QUERY_FIX_ENABLED: 'true', KF_OFF_TOPIC_REPLY: '闲聊话术' },
      queryFixResult: '不该被调用',
    });
    await run(service);

    expect(kfQueryFixService.fixQuery).not.toHaveBeenCalled();
    expect(knowledge.retrieve).not.toHaveBeenCalled();
  });

  it('CONSULT + 生成层 escalateToHuman → 智能选顾问转接 + ESCALATED（重构后行为保持）', async () => {
    const { service, prisma, escalationRouter } = createService({
      llmResponse: {
        escalateToHuman: true,
        reply: '人工话术',
        escalationReason: '客户要求人工',
      },
    });
    await run(service);

    expect(escalationRouter.transferToHuman).toHaveBeenCalledWith(
      'wk',
      'wo',
      'contact1',
      'CONSULT',
      { forceTransfer: false, sessionId: 'session1' },
    );
    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('CONSULT');
    expect(msg.escalationReason).toBe('客户要求人工');
    expect(msg.aiIntentLevel).toBe('LOW');
    expect(prisma.conversationSession.update.mock.calls[0][0].data.state).toBe('ESCALATED');
    expect(prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact1' },
      data: { status: 'ESCALATED' },
    });
  });

  it('CONSULT 轮次超阈值 → 兜底二维码引导保留', async () => {
    const { service, prisma } = createService({ turnCount: 25 });
    await run(service);

    // maybeSendContactCard 的幂等查询（humanServicerUserid 未配置 → 查询后跳过）
    expect(prisma.conversationMessage.findFirst).toHaveBeenCalled();
  });

  it('classify 降级（CONSULT/0）→ 全流程正常（端到端可用性）', async () => {
    const { service, salesLlmService, prisma } = createService({
      route: { intent: 'CONSULT', confidence: 0 },
    });
    await run(service);

    expect(salesLlmService.generateReply).toHaveBeenCalled();
    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('CONSULT');
  });

  it('CONSULT + sendPaymentLink → 建单发订单卡（现有第二购买路径保留）', async () => {
    const { service, orderService, kfApiService } = createService({
      llmResponse: { sendPaymentLink: true, recommendedProductId: 'cleanser' },
      settingsMap: { MINIAPP_APPID: 'wx123' },
    });
    await run(service);

    expect(orderService.createOrder).toHaveBeenCalled();
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
  });
});
