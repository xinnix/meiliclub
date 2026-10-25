import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KfPipelineInterpreter } from './kf-pipeline-interpreter.service';
import type { KfPipelineRunContext } from './kf-pipeline-interpreter.service';
import { KF_DEFAULT_PIPELINE_STEPS } from '@wesale/shared';

/**
 * KfPipelineInterpreter 步骤语义：
 * - tryRun 降级三态：行缺失/停用 → false；配置非法 → false（落回硬编码）；接管后异常向上传播
 * - queryFix 步骤：enabled 开关 + fixedQuery 供检索消费 + 失败降级原文
 * - generate 步骤：singleOnly 直达单次生成；toolLoopFirst 走工具循环（失败回退单次）
 */

const SESSION = {
  id: 'session1',
  contactId: 'contact1',
  state: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  resetAt: null as Date | null,
  contact: { profileSummary: null },
};

function makeDeps() {
  const prisma = {
    agentPipeline: { findUnique: vi.fn().mockResolvedValue(null) },
    contact: { findUnique: vi.fn().mockResolvedValue({ userId: 'user1' }) },
    conversationMessage: { create: vi.fn().mockResolvedValue({}) },
    conversationSession: { update: vi.fn().mockResolvedValue({}) },
  };
  const settings = { get: vi.fn(() => undefined) };
  const kfIntentService = {
    classify: vi.fn().mockResolvedValue({ intent: 'CONSULT', confidence: 0.7 }),
  };
  const kfQueryFixService = { fixQuery: vi.fn().mockResolvedValue('胃痛 吃什么') };
  const knowledge = {
    retrieve: vi.fn().mockResolvedValue([{ title: 't', sourceUrl: 'https://x' }]),
    formatForPrompt: vi.fn(() => 'refs'),
  };
  const kfAgentService = {
    generateReplyWithTools: vi.fn().mockResolvedValue({
      reply: 'r',
      newState: 'NEEDS_DISCOVERY',
      intentLevel: 'LOW',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0.8,
      references: [],
      toolTrace: ['query_my_orders'],
    }),
  };
  const salesLlmService = {
    generateReply: vi.fn().mockResolvedValue({
      reply: 's',
      newState: 'NEEDS_DISCOVERY',
      intentLevel: 'LOW',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0.6,
      references: [],
    }),
    validateTransition: vi.fn((_c: string, s: string) => s),
    getFallbackResponse: vi.fn(),
  };
  const replyActions = {
    replyOffTopic: vi.fn().mockResolvedValue(undefined),
    replyWithProductCard: vi.fn().mockResolvedValue(undefined),
    hasSentProductCard: vi.fn().mockResolvedValue(false),
    escalateAndReply: vi.fn().mockResolvedValue(undefined),
    appendKnowledgeReferences: vi.fn((reply: string) => reply),
    maybeSendContactCard: vi.fn().mockResolvedValue(undefined),
    sendOrderCard: vi.fn().mockResolvedValue(undefined),
  };
  const kfApiService = { sendText: vi.fn().mockResolvedValue({}) };

  const agentResolver = { resolve: vi.fn().mockResolvedValue({ toolAllowlist: null }) };
  const registry = {
    execute: vi.fn().mockResolvedValue({ ok: true, content: '{}', result: { total: 1 } }),
  };
  const compliance = {
    isEnabled: vi.fn(() => true),
    fallbackReply: vi.fn(() => '合规兜底话术'),
    check: vi.fn((): { ok: true } | { ok: false; words: string[] } => ({ ok: true })),
  };

  const service = new KfPipelineInterpreter(
    prisma as any,
    settings as any,
    kfIntentService as any,
    kfQueryFixService as any,
    knowledge as any,
    kfAgentService as any,
    salesLlmService as any,
    replyActions as any,
    kfApiService as any,
    compliance as any,
    agentResolver as any,
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory
    { get: vi.fn().mockResolvedValue(null), del: vi.fn().mockResolvedValue(undefined) } as any, // redisService（C2-1 回收接续标记）
    registry as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    service,
    prisma,
    settings,
    kfIntentService,
    kfQueryFixService,
    knowledge,
    kfAgentService,
    salesLlmService,
    replyActions,
    kfApiService,
    compliance,
    agentResolver,
    registry,
  };
}

function baseCtx(): Pick<
  KfPipelineRunContext,
  'openKfId' | 'externalUserId' | 'session' | 'recentMessages'
> {
  return {
    openKfId: 'wk',
    externalUserId: 'wo',
    session: { ...SESSION },
    recentMessages: [
      { role: 'user', content: '在吗' },
      { role: 'assistant', content: '在的' },
      { role: 'user', content: '胃疼吃什么' },
    ],
  };
}

describe('KfPipelineInterpreter.tryRun 降级语义', () => {
  let deps: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    deps = makeDeps();
  });

  it('行缺失 / 停用 → false（调用方落回硬编码）', async () => {
    expect(await deps.service.tryRun('kf_reception', baseCtx())).toBe(false);

    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: false,
      steps: { steps: [] },
    });
    expect(await deps.service.tryRun('kf_reception', baseCtx())).toBe(false);
    expect(deps.kfIntentService.classify).not.toHaveBeenCalled();
  });

  it('配置非法（缺 persistTurn）→ false + warn，不执行任何步骤', async () => {
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: { steps: [{ type: 'intent' }] },
    });
    expect(await deps.service.tryRun('kf_reception', baseCtx())).toBe(false);
    expect(deps.kfIntentService.classify).not.toHaveBeenCalled();
  });

  it('接管后步骤异常 → 向上传播（不落回，防重复发送）', async () => {
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: { steps: KF_DEFAULT_PIPELINE_STEPS },
    });
    deps.kfIntentService.classify.mockRejectedValue(new Error('llm down'));
    await expect(deps.service.tryRun('kf_reception', baseCtx())).rejects.toThrow('llm down');
  });
});

describe('KfPipelineInterpreter 步骤语义', () => {
  let deps: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    deps = makeDeps();
  });

  it('queryFix enabled → fixQuery 产出 fixedQuery 供检索；disabled → 不触达', async () => {
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: {
        steps: [
          { type: 'queryFix', enabled: true, historyWindow: 4, timeoutMs: 5000 },
          { type: 'knowledgeRetrieve' },
          { type: 'generate', mode: 'singleOnly' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ],
      },
    });
    await deps.service.tryRun('kf_reception', baseCtx());

    expect(deps.kfQueryFixService.fixQuery).toHaveBeenCalledWith(expect.anything(), '胃疼吃什么', {
      historyWindow: 4,
      timeoutMs: 5000,
    });
    // 检索用改写后的 query
    expect(deps.knowledge.retrieve).toHaveBeenCalledWith('胃痛 吃什么', 5);
    // singleOnly：不走工具循环，直达单次生成
    expect(deps.kfAgentService.generateReplyWithTools).not.toHaveBeenCalled();
    expect(deps.salesLlmService.generateReply).toHaveBeenCalledTimes(1);
  });

  it('queryFix 失败降级原文（fixQuery 返回原文，检索照常）', async () => {
    deps.kfQueryFixService.fixQuery.mockResolvedValue('胃疼吃什么');
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: {
        steps: [
          { type: 'queryFix', enabled: true },
          { type: 'knowledgeRetrieve' },
          { type: 'generate', mode: 'singleOnly' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ],
      },
    });
    await deps.service.tryRun('kf_reception', baseCtx());
    expect(deps.knowledge.retrieve).toHaveBeenCalledWith('胃疼吃什么', 5);
  });

  it('toolLoopFirst：工具循环优先，toolTrace 记入落库 internalNote', async () => {
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: { steps: KF_DEFAULT_PIPELINE_STEPS },
    });
    await deps.service.tryRun('kf_reception', baseCtx());

    expect(deps.kfAgentService.generateReplyWithTools).toHaveBeenCalledTimes(1);
    expect(deps.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ internalNote: 'tools=query_my_orders' }),
    });
    expect(deps.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', 'r');
  });

  it('工具循环失败 → 回退单次生成（三级降级链内建）', async () => {
    deps.kfAgentService.generateReplyWithTools.mockRejectedValue(new Error('budget out'));
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: { steps: KF_DEFAULT_PIPELINE_STEPS },
    });
    await deps.service.tryRun('kf_reception', baseCtx());

    expect(deps.salesLlmService.generateReply).toHaveBeenCalledTimes(1);
    expect(deps.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', 's');
  });

  it('branch fall-through：未命中的分支走完主链；escalate 后短路不再执行后续', async () => {
    // 意图 UNKNOWN 且管线不含 UNKNOWN case（自定义 branch）→ 落回主链生成
    deps.kfIntentService.classify.mockResolvedValue({ intent: 'UNKNOWN', confidence: 0.4 });
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: {
        steps: [
          { type: 'intent' },
          { type: 'branch', cases: [{ when: ['OFF_TOPIC'], steps: [{ type: 'offTopicReply' }] }] },
          { type: 'knowledgeRetrieve' },
          { type: 'generate', mode: 'singleOnly' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ],
      },
    });
    await deps.service.tryRun('kf_reception', baseCtx());

    expect(deps.replyActions.replyOffTopic).not.toHaveBeenCalled();
    expect(deps.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', 's');
    expect(deps.prisma.conversationMessage.create).toHaveBeenCalledTimes(1);

    // OFF_TOPIC 命中 → 短路，主链不执行
    deps.kfIntentService.classify.mockResolvedValue({ intent: 'OFF_TOPIC', confidence: 0.9 });
    deps.prisma.conversationMessage.create.mockClear();
    deps.kfApiService.sendText.mockClear();
    await deps.service.tryRun('kf_reception', baseCtx());
    expect(deps.replyActions.replyOffTopic).toHaveBeenCalledTimes(1);
    expect(deps.kfApiService.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.conversationMessage.create).not.toHaveBeenCalled();
  });
});

describe('KfPipelineInterpreter 新增步骤（keywordScan / toolCall / compliance）', () => {
  let deps: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    deps = makeDeps();
  });

  const load = (steps: unknown[]) => {
    deps.prisma.agentPipeline.findUnique.mockResolvedValue({
      enabled: true,
      version: 1,
      steps: { steps },
    });
  };

  it('keywordScan 命中 → 转人工 + 短路（不烧意图 LLM，不生成）', async () => {
    load([
      { type: 'keywordScan', keywords: ['转人工', '投诉'] },
      { type: 'intent' },
      { type: 'generate', mode: 'singleOnly' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ]);
    await deps.service.tryRun('kf_reception', baseCtx()); // 尾条「胃疼吃什么」不含关键词

    expect(deps.replyActions.escalateAndReply).not.toHaveBeenCalled();
    expect(deps.kfIntentService.classify).toHaveBeenCalledTimes(1);

    // 命中「投诉」
    deps.kfApiService.sendText.mockClear();
    const ctx2 = baseCtx();
    ctx2.recentMessages = [...ctx2.recentMessages, { role: 'user', content: '我要投诉你们' }];
    await deps.service.tryRun('kf_reception', ctx2);
    expect(deps.replyActions.escalateAndReply).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.anything(),
      expect.objectContaining({ reason: '关键词触发: 投诉', routeIntent: 'CONSULT' }),
    );
    expect(deps.kfIntentService.classify).toHaveBeenCalledTimes(1); // 短路：意图步未再执行
    expect(deps.kfApiService.sendText).not.toHaveBeenCalled(); // 主链未走
  });

  it('compliance 违规 → 拦截主回复 + 兜底话术转人工 + 短路（订单卡/落库全跳过）', async () => {
    deps.salesLlmService.generateReply.mockResolvedValue({
      reply: '这款精华是最好的',
      newState: 'NEEDS_DISCOVERY',
      intentLevel: 'LOW',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0.8,
      references: [],
    });
    deps.compliance.check.mockReturnValue({ ok: false, words: ['最好'] } as const);
    load([
      { type: 'generate', mode: 'singleOnly' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ]);
    await deps.service.tryRun('kf_reception', baseCtx());

    expect(deps.compliance.check).toHaveBeenCalledWith('这款精华是最好的');
    expect(deps.kfApiService.sendText).not.toHaveBeenCalled(); // 违规文本未发出
    expect(deps.replyActions.escalateAndReply).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.anything(),
      expect.objectContaining({
        reply: '合规兜底话术',
        reason: '合规拦截: 最好',
      }),
    );
    expect(deps.prisma.conversationMessage.create).not.toHaveBeenCalled(); // persistTurn 被短路
  });

  it('toolCall 成功 → 结果写 stepOutputs；白名单外按 onFailure 继续', async () => {
    deps.registry.execute.mockResolvedValue({
      ok: true,
      content: '{"total":1}',
      result: { total: 1 },
    });
    load([
      {
        type: 'toolCall',
        tool: 'query_my_orders',
        args: { onlyShipped: true },
        outputKey: 'orders',
      },
      { type: 'generate', mode: 'singleOnly' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ]);
    await deps.service.tryRun('kf_reception', baseCtx());

    // 身份硬绑定 ctx + 白名单（resolver 出口 allow=null → undefined 全量）
    expect(deps.registry.execute).toHaveBeenCalledWith(
      'query_my_orders',
      { onlyShipped: true },
      expect.objectContaining({ adminId: 'kf:wo', contactId: 'contact1', userId: 'user1' }),
      undefined,
    );
    expect(deps.kfApiService.sendText).toHaveBeenCalled(); // onFailure=continue → 主链照常
  });

  it('toolCall 白名单拒绝 → onFailure=abort 短路；=continue 走主链', async () => {
    deps.agentResolver.resolve.mockResolvedValue({ toolAllowlist: ['query_my_points'] });
    deps.registry.execute.mockResolvedValue({
      ok: false,
      content: '工具不在当前场景授权清单内: query_my_orders',
      result: { isError: true },
    });

    load([
      { type: 'toolCall', tool: 'query_my_orders', onFailure: 'continue' },
      { type: 'generate', mode: 'singleOnly' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ]);
    await deps.service.tryRun('kf_reception', baseCtx());
    expect(deps.kfApiService.sendText).toHaveBeenCalledTimes(1); // continue → 照常回复
    expect(deps.registry.execute).toHaveBeenCalledWith(
      'query_my_orders',
      {},
      expect.anything(),
      ['query_my_points'], // 白名单透传双保险
    );

    deps.registry.execute.mockClear();
    deps.kfApiService.sendText.mockClear();
    load([
      { type: 'toolCall', tool: 'query_my_orders', onFailure: 'abort' },
      { type: 'generate', mode: 'singleOnly' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ]);
    await deps.service.tryRun('kf_reception', baseCtx());
    expect(deps.kfApiService.sendText).not.toHaveBeenCalled(); // abort → 短路不发送
  });
});
