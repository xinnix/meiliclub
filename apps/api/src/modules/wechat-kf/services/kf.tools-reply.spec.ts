import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * CONSULT 生成全流程的工具循环接线语义：
 * - KfAgentService 成功 + references 白名单过滤（只拼本轮检索命中条目的 URL，≤2 条，合入主回复单条下发）
 * - 工具循环 throw → 回退单次生成；单次也 throw → 固定兜底
 * - KF_TOOLS_ENABLED=false → 直接单次生成（不触工具循环）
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

const BASE_RESPONSE = {
  reply: '根据知识库，这款产品支持七天无理由退货。',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
};

function createService(
  opts: {
    kfAgentError?: Error;
    kfAgentToolTrace?: string[];
    kfAgentResponse?: any;
    singleReply?: any;
    singleReplyError?: Error;
    knowledgeHits?: any[];
    llmReferences?: string[];
    settingsMap?: Record<string, string>;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue({ ...SESSION }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([{ role: 'user', content: '能退货吗' }]),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'contact1', userId: 'user_1' }),
    },
  };
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: 1 }),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    sendText: vi.fn().mockResolvedValue({}),
    sendLink: vi.fn().mockResolvedValue({}),
    sendMiniProgram: vi.fn().mockResolvedValue({}),
    sendKfMessage: vi.fn().mockResolvedValue({}),
    uploadCardCover: vi.fn().mockResolvedValue('thumb_media_1'),
    humanServicerUserid: undefined,
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
    ...opts.settingsMap,
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  const salesLlmService = {
    generateReply: opts.singleReplyError
      ? vi.fn().mockRejectedValue(opts.singleReplyError)
      : vi.fn().mockResolvedValue(opts.singleReply ?? BASE_RESPONSE),
    validateTransition: vi.fn((_c: string, s: string) => s),
    getFallbackResponse: vi.fn().mockReturnValue({ ...BASE_RESPONSE, reply: '兜底话术' }),
  };
  const knowledge = {
    retrieve: vi.fn().mockResolvedValue(opts.knowledgeHits ?? []),
    formatForPrompt: vi.fn(() => '## 知识库参考资料\n- 【政策】退货政策'),
  };
  const kfIntentService = {
    classify: vi.fn().mockResolvedValue({ intent: 'CONSULT', confidence: 0.8 }),
  };
  const escalationRouter = {
    transferToHuman: vi.fn().mockResolvedValue({ target: null, transOk: false }),
    dispatchHandoff: vi.fn().mockResolvedValue(undefined),
  };
  const kfAgentService = {
    generateReplyWithTools: opts.kfAgentError
      ? vi.fn().mockRejectedValue(opts.kfAgentError)
      : vi.fn().mockResolvedValue(
          opts.kfAgentResponse ?? {
            ...BASE_RESPONSE,
            references: opts.llmReferences,
            toolTrace: opts.kfAgentToolTrace ?? [],
          },
        ),
  };

  const orderService = {
    createOrder: vi.fn().mockResolvedValue({
      orderNo: 'WS20261011TEST01',
      product: { name: 'a-slug 商品' },
      items: [{ product: { name: 'a-slug 商品' } }],
    }),
  };
  // 真实动作层（与主服务共享同一批 mock）
  const replyActions = new KfReplyActionsService(
    kfApiService as any,
    settings as any,
    prisma as any,
    {
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
    } as any, // redisService（C2-1 回收接续标记）
    null as any, // contactWayService
    escalationRouter as any,
    orderService as any,
    {} as any, // llmClient / agentResolver / compliance（产品简介降级链不触发）
    {} as any,
    {} as any,
  );
  (replyActions as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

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
    kfAgentService as any,
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory（空记忆卡不注入）
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    replyActions as any,
    null as any, // pipelineInterpreter（KF_PIPELINE_ENABLED 未开，不触达）
    complianceStub as any, // 主回复路径会跑 check（stub 恒 ok）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, salesLlmService, kfAgentService };
}

describe('executeAutoReply 工具循环接线', () => {
  afterEach(() => vi.restoreAllMocks());

  it('references 白名单：只拼本轮检索命中的 sourceUrl（≤2 条），合入主回复单条发送', async () => {
    const { service, kfApiService, prisma } = createService({
      knowledgeHits: [
        {
          nodeType: 'POLICY',
          title: '退货政策',
          content: '7 天无理由',
          sourceUrl: 'https://shop.example.com/return',
          score: 0.9,
        },
        {
          nodeType: 'ENTITY',
          title: '净水器说明',
          content: '…',
          sourceUrl: 'https://shop.example.com/purifier',
          score: 0.8,
        },
      ],
      llmReferences: [
        'https://shop.example.com/return', // 白名单内
        'https://evil.example.com/fake', // 编造 → 过滤
        'https://shop.example.com/purifier', // 白名单内
      ],
    });
    await (service as any).executeAutoReply('wk', 'wo');

    // 单条下发：不再发链接卡片，参考合入主回复
    expect(kfApiService.sendLink).not.toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
    const sent = kfApiService.sendText.mock.calls[0][2];
    expect(sent).toContain('七天无理由退货');
    expect(sent).toContain('《退货政策》\nhttps://shop.example.com/return');
    expect(sent).toContain('《净水器说明》\nhttps://shop.example.com/purifier');
    // 参考区排版：正文后空行起「📎 参考来源」，标题与 URL 分行，条目前空行
    expect(sent).toContain(
      '\n\n📎 参考来源\n\n《退货政策》\nhttps://shop.example.com/return\n\n《净水器说明》\nhttps://shop.example.com/purifier',
    );
    expect(sent).not.toContain('evil.example.com');
    // 落库无 LINK_CARD，主消息 content 与实发一致
    const creates = prisma.conversationMessage.create.mock.calls.map((c: any[]) => c[0].data);
    expect(creates.filter((d: any) => d.type === 'LINK_CARD')).toHaveLength(0);
    const mainReply = creates.find((d: any) => d.role === 'assistant' && d.type === 'TEXT');
    expect(mainReply.content).toBe(sent);
  });

  it('references 超上限 → 只拼前 2 条', async () => {
    const { service, kfApiService } = createService({
      knowledgeHits: [
        { nodeType: 'POLICY', title: 'A', content: '', sourceUrl: 'https://s.example/a', score: 1 },
        {
          nodeType: 'POLICY',
          title: 'B',
          content: '',
          sourceUrl: 'https://s.example/b',
          score: 0.9,
        },
        {
          nodeType: 'POLICY',
          title: 'C',
          content: '',
          sourceUrl: 'https://s.example/c',
          score: 0.8,
        },
      ],
      llmReferences: ['https://s.example/a', 'https://s.example/b', 'https://s.example/c'],
    });
    await (service as any).executeAutoReply('wk', 'wo');
    const sent = kfApiService.sendText.mock.calls[0][2];
    expect(sent).toContain('https://s.example/a');
    expect(sent).toContain('https://s.example/b');
    expect(sent).not.toContain('https://s.example/c');
  });

  it('检索无命中（白名单空）→ LLM 回抄的 URL 全部过滤，不附来源（A2-4：宁少附不误附）', async () => {
    const { service, kfApiService } = createService({
      knowledgeHits: [{ nodeType: 'POLICY', title: 'A', content: '', score: 1 }], // 无 sourceUrl
      llmReferences: ['https://s.example/a'],
    });
    await (service as any).executeAutoReply('wk', 'wo');
    const sent = kfApiService.sendText.mock.calls[0][2];
    expect(sent).not.toContain('https://s.example/a');
    expect(sent).not.toContain('📎 参考来源');
  });

  it('主回复 internalNote 记录 toolTrace 审计', async () => {
    const { service, prisma } = createService({
      kfAgentToolTrace: ['query_my_orders', 'query_my_points'],
    });
    await (service as any).executeAutoReply('wk', 'wo');
    const mainReply = prisma.conversationMessage.create.mock.calls
      .map((c: any[]) => c[0].data)
      .find((d: any) => d.role === 'assistant' && d.type === 'TEXT');
    expect(mainReply.internalNote).toBe('tools=query_my_orders,query_my_points');
  });

  it('工具循环 throw → 回退单次生成仍成功发送', async () => {
    const { service, kfApiService, salesLlmService, kfAgentService } = createService({
      kfAgentError: new Error('工具循环轮数达上限'),
    });
    await (service as any).executeAutoReply('wk', 'wo');
    expect(kfAgentService.generateReplyWithTools).toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.stringContaining('七天无理由'),
    );
  });

  it('工具循环与单次生成都失败 → 固定兜底话术', async () => {
    const { service, kfApiService } = createService({
      kfAgentError: new Error('LLM 超时'),
      singleReplyError: new Error('LLM 超时'),
    });
    await (service as any).executeAutoReply('wk', 'wo');
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '兜底话术');
  });

  it('KF_TOOLS_ENABLED=false → 不触工具循环，直接单次生成', async () => {
    const { service, kfApiService, salesLlmService, kfAgentService } = createService({
      settingsMap: { KF_TOOLS_ENABLED: 'false' },
    });
    await (service as any).executeAutoReply('wk', 'wo');
    expect(kfAgentService.generateReplyWithTools).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalled();
  });

  it('防双卡：toolTrace 含 create_package_order 时 sendPaymentLink 不再触发单商品订单卡', async () => {
    const { service, kfApiService } = createService({
      settingsMap: { MINIAPP_APPID: 'wx123' },
      kfAgentResponse: {
        ...BASE_RESPONSE,
        sendPaymentLink: true,
        recommendedProductId: 'a-slug',
        toolTrace: ['create_package_order'],
      },
    });
    await (service as any).executeAutoReply('wk', 'wo');
    // 守卫生效：不建单、不发订单卡（LLM 收尾话术照发）
    expect(kfApiService.sendText).toHaveBeenCalled();
    expect(kfApiService.sendMiniProgram).not.toHaveBeenCalled();
  });

  it('无打包工具时 sendPaymentLink 仍走单商品订单卡（items 归一化传参）', async () => {
    const { service, kfApiService } = createService({
      settingsMap: { MINIAPP_APPID: 'wx123' },
      kfAgentResponse: {
        ...BASE_RESPONSE,
        sendPaymentLink: true,
        recommendedProductId: 'a-slug',
        toolTrace: ['query_my_points'],
      },
    });
    await (service as any).executeAutoReply('wk', 'wo');
    // 单商品订单卡：pagePath 落订单确认页（标题/建单细节由 kf-reply-actions 测试覆盖）
    expect(kfApiService.sendMiniProgram).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.objectContaining({
        pagePath: expect.stringContaining('pages/order/confirm/index?orderNo='),
      }),
    );
  });
});
