import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * P0 多媒体回执（docs/dev/kf-media-handling-plan.md §4）：
 * - 纯媒体批 → 分类型 ACK（发送成功后落库 media_ack 标记 + msgid 写 kfMsgId），不跑 AI
 * - 图文混合批 → 无 ACK，AI 正常回复且历史注入媒体占位（盲答修复）
 * - 去重窗（90s 内已回执）静默；ACK 发送失败不落库仍收敛
 * - KF_MEDIA_REPLY_ENABLED=false → 行为回到开关前（纯媒体批走 AI）
 * - state=3 未回收 → 无任何发送（95018 安全）；Redis 降级媒体消息不触发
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
  reply: '好的，收到',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
};

const now = Date.now();
const ts = (agoMs: number) => new Date(now - agoMs);

/** 批次行构造（decideMediaAck 查询返回，desc 序） */
function row(partial: {
  role: 'user' | 'assistant';
  type: string;
  origin: 'CUSTOMER' | 'SERVICER';
  sendTime: Date;
  servicerUserId?: string | null;
  internalNote?: string | null;
}) {
  return { servicerUserId: null, internalNote: null, ...partial };
}
/** 上一轮 AI 回复行（批次锚点） */
const ANCHOR = row({
  role: 'assistant',
  type: 'TEXT',
  origin: 'SERVICER',
  sendTime: ts(3_600_000),
});

function createService(
  opts: {
    settingsMap?: Record<string, string>;
    serviceState?: number;
    batchRows?: any[];
    historyRows?: any[];
    sendTextResult?: any;
    sendTextReject?: Error;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue({ ...SESSION }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findMany: vi.fn((args: any) =>
        // 历史查询带 type 过滤；批次判定查询只按 sessionId
        Promise.resolve(args.where.type ? (opts.historyRows ?? []) : (opts.batchRows ?? [])),
      ),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'contact1' }),
    },
  };
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: opts.serviceState ?? 1 }),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    sendText: opts.sendTextReject
      ? vi.fn().mockRejectedValue(opts.sendTextReject)
      : vi.fn().mockResolvedValue(opts.sendTextResult ?? { errcode: 0, msgid: 'MSG_ACK_1' }),
    humanServicerUserid: undefined,
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
    KF_TOOLS_ENABLED: 'false',
    KF_HUMAN_IDLE_RECLAIM_MINUTES: '10',
    ...opts.settingsMap,
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  const salesLlmService = {
    generateReply: vi.fn().mockResolvedValue(NORMAL_LLM),
    validateTransition: vi.fn((_c: string, s: string) => s),
    getFallbackResponse: vi.fn(),
  };
  const kfIntentService = {
    classify: vi.fn().mockResolvedValue({ intent: 'CONSULT', confidence: 0.8 }),
  };
  const knowledge = { retrieve: vi.fn().mockResolvedValue([]), formatForPrompt: vi.fn(() => '') };
  const orderService = { createOrder: vi.fn().mockResolvedValue({ orderNo: 'NO1' }) };
  const escalationRouter = {
    transferToHuman: vi.fn().mockResolvedValue({ target: null, transOk: false }),
    dispatchHandoff: vi.fn().mockResolvedValue(undefined),
  };

  const replyActions = new KfReplyActionsService(
    kfApiService as any,
    settings as any,
    prisma as any,
    {
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
    } as any,
    null as any, // contactWayService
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
  const redisService = {
    getClient: vi.fn(() => null),
    get: vi.fn().mockResolvedValue(null),
    del: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue(undefined),
  };
  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma as any,
    redisService as any,
    salesLlmService as any,
    knowledge as any,
    kfIntentService as any,
    null as any, // kfAgentService
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    replyActions as any,
    null as any, // pipelineInterpreter
    complianceStub as any,
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, salesLlmService, kfIntentService, settings };
}

const run = (svc: WechatKfService) => svc['executeAutoReply']('wk', 'wo');

describe('P0 多媒体回执（executeAutoReply 三态批次判定）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('纯图批：发分类型 ACK 并落库 media_ack 标记（msgid 写 kfMsgId），不跑 AI', async () => {
    const { service, kfApiService, prisma, kfIntentService, salesLlmService } = createService({
      batchRows: [
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        ANCHOR,
      ],
    });
    await run(service);

    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.stringContaining('收到您的图片'),
    );
    expect(prisma.conversationMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          internalNote: 'media_ack:image',
          kfMsgId: 'MSG_ACK_1',
          origin: 'SERVICER',
        }),
      }),
    );
    expect(kfIntentService.classify).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();
  });

  it('语音+图片混合媒体批：单条 ACK 两行拼接，顺序 语音→图片', async () => {
    const { service, kfApiService } = createService({
      batchRows: [
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(4_000) }),
        row({ role: 'user', type: 'VOICE', origin: 'CUSTOMER', sendTime: ts(6_000) }),
        ANCHOR,
      ],
    });
    await run(service);

    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
    const ackText = kfApiService.sendText.mock.calls[0][2] as string;
    expect(ackText).toContain('收到您的语音');
    expect(ackText).toContain('收到您的图片');
    expect(ackText.indexOf('收到您的语音')).toBeLessThan(ackText.indexOf('收到您的图片'));
    expect(kfApiService.sendText.mock.calls[0][2]).toBe(ackText);
  });

  it('图文混合批：不发 ACK，AI 正常回复，历史注入媒体占位（盲答修复）', async () => {
    const { service, kfApiService, prisma, kfIntentService, salesLlmService } = createService({
      batchRows: [
        row({ role: 'user', type: 'TEXT', origin: 'CUSTOMER', sendTime: ts(4_000) }),
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        ANCHOR,
      ],
      historyRows: [
        { role: 'user', type: 'TEXT', content: '看看这张图', sendTime: ts(4_000) },
        { role: 'user', type: 'IMAGE', content: '{"media_id":"m1"}', sendTime: ts(5_000) },
      ],
    });
    await run(service);

    // 无媒体回执落库（唯一 create 是 AI 回复行）
    expect(prisma.conversationMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ content: '好的，收到', internalNote: null }),
      }),
    );
    expect(salesLlmService.generateReply).toHaveBeenCalledTimes(1);
    // 历史里媒体行映射为占位，AI 不再对图片全盲
    const classifyArg = kfIntentService.classify.mock.calls[0][0] as { content: string }[];
    expect(
      classifyArg.some((m) => m.content.includes('[图片]（顾客发来图片，内容暂无法查看）')),
    ).toBe(true);
    expect(classifyArg.some((m) => m.content === '看看这张图')).toBe(true);
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '好的，收到');
  });

  it('去重窗：90s 内已发过媒体回执 → 静默收敛不重发', async () => {
    const { service, kfApiService, salesLlmService } = createService({
      batchRows: [
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        row({
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          sendTime: ts(30_000),
          internalNote: 'media_ack:image',
        }),
      ],
    });
    await run(service);

    expect(kfApiService.sendText).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();
  });

  it('ACK 发送失败：不落库仍收敛（不落回 AI 防陈旧语境幻觉）', async () => {
    const { service, prisma, salesLlmService } = createService({
      batchRows: [
        row({ role: 'user', type: 'VOICE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        ANCHOR,
      ],
      sendTextReject: new Error('95018 session status invalid'),
    });
    await run(service);

    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();
  });

  it('KF_MEDIA_REPLY_ENABLED=false：纯媒体批走 AI（回到开关前行为）', async () => {
    const { service, kfIntentService } = createService({
      settingsMap: { KF_MEDIA_REPLY_ENABLED: 'false' },
      batchRows: [
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        ANCHOR,
      ],
      historyRows: [
        { role: 'user', type: 'IMAGE', content: '{"media_id":"m1"}', sendTime: ts(5_000) },
      ],
    });
    await run(service);

    expect(kfIntentService.classify).toHaveBeenCalledTimes(1);
  });

  it('state=3 人工接待未回收：无任何发送（媒体消息同样不打扰人工）', async () => {
    const { service, kfApiService } = createService({
      serviceState: 3,
      settingsMap: { KF_HUMAN_IDLE_RECLAIM_MINUTES: '0' },
      batchRows: [
        row({ role: 'user', type: 'IMAGE', origin: 'CUSTOMER', sendTime: ts(5_000) }),
        ANCHOR,
      ],
    });
    await run(service);

    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });
});

describe('P0 媒体消息 Redis 降级保护', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Redis 不可用：媒体消息不触发自动回复，文本消息照常立即回复', async () => {
    const { service } = createService();
    const spy = vi.spyOn(service as any, 'executeAutoReply').mockResolvedValue(undefined);

    await (service as any).enqueueForAutoReply('wk:wo', 'wk', 'wo', '[media:image:m1]', {
      isMedia: true,
    });
    expect(spy).not.toHaveBeenCalled();

    await (service as any).enqueueForAutoReply('wk:wo', 'wk', 'wo', '你好');
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
