import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * executeAutoReply 前置意图路由分发语义：
 * - OFF_TOPIC → 固定话术短路（不检索、不生成，会话状态不动）
 * - SALES → 引导语 + 产品卡（商品详情页 pagePath）；防重/未命中落回生成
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
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ ...SESSION, turnCount: opts.turnCount ?? SESSION.turnCount }),
      update: vi.fn().mockResolvedValue({}),
    },
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(opts.existingCard ? { id: 'sent' } : null),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([{ role: 'user', content: '你好' }]),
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
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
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

  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma as any,
    null as any, // redisService
    salesLlmService as any,
    orderService as any,
    null as any, // contactWayService
    knowledge as any,
    kfIntentService as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  (service as any).resolveCardThumbMediaId = vi.fn().mockResolvedValue('thumb-media-id');
  return {
    service,
    kfApiService,
    prisma,
    salesLlmService,
    kfIntentService,
    knowledge,
    orderService,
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

    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.type).toBe('MINIPROGRAM');
    expect(msg.routeIntent).toBe('SALES');
    expect(msg.recommendedProductId).toBe('cleanser');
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

  it('AFTERSALE：trans(3) + 固定话术 + 消息与会话/联系人收敛 ESCALATED', async () => {
    const { service, kfApiService, prisma, salesLlmService } = createService({
      route: { intent: 'AFTERSALE', confidence: 0.8 },
      settingsMap: { KF_ESCALATE_REPLY: '转接话术' },
    });
    await run(service);

    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3);
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '转接话术');
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();

    const msg = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.routeIntent).toBe('AFTERSALE');
    expect(msg.escalationReason).toContain('AFTERSALE');
    const update = prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBe('ESCALATED');
    expect(prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact1' },
      data: { status: 'ESCALATED' },
    });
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

  it('CONSULT + 生成层 escalateToHuman → trans(3) + ESCALATED（重构后行为保持）', async () => {
    const { service, kfApiService, prisma } = createService({
      llmResponse: {
        escalateToHuman: true,
        reply: '人工话术',
        escalationReason: '客户要求人工',
      },
    });
    await run(service);

    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 3);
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
