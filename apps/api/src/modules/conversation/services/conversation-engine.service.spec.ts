import { describe, expect, it, vi } from 'vitest';
import { ConversationEngine } from './conversation-engine.service';
import type { ConversationTurnInput } from '../types';

/**
 * ConversationEngine 通道无关内核（S2 自 executeAutoReply 行为等价抽取）：
 * - 意图路由语义归一（OFF_TOPIC/SALES 短路与落回/AFTERSALE·UNKNOWN 升级）
 * - 三级降级链（工具循环 → 单次生成 → 固定兜底；toolsEnabled=false 直走单次）
 * - 状态机校验 / 合规拦截 / 检索降级 / references 透传
 * 引擎纯判定零 I/O：发送与落库不在断言范围（通道适配器职责）。
 */

function makeDeps(overrides: Record<string, any> = {}) {
  return {
    agent: { generate: vi.fn() },
    kernel: {
      singleGenerate: vi.fn(),
      validateTransition: vi.fn(
        (_cur: string, suggested: string) => suggested, // 恒合法，状态机细节由 ConversationStateService 单测
      ),
      fallbackResponse: vi.fn().mockReturnValue({
        reply: '兜底话术',
        newState: 'GREETING',
        intentLevel: 'UNKNOWN',
        sendPaymentLink: false,
        escalateToHuman: false,
        confidence: 0,
      }),
    },
    knowledge: {
      retrieve: vi.fn().mockResolvedValue([]),
      formatForPrompt: vi.fn().mockReturnValue(''),
    },
    compliance: {
      check: vi.fn().mockReturnValue({ ok: true } as const),
      fallbackReply: vi.fn().mockReturnValue('合规兜底话术'),
    },
    ...overrides,
  };
}

function makeInput(overrides: Partial<ConversationTurnInput> = {}): ConversationTurnInput {
  return {
    sceneKey: 'kf_reception',
    state: 'GREETING',
    intentLevel: 'UNKNOWN',
    turnCount: 1,
    messages: [{ role: 'user', content: '这个产品怎么用？' }],
    toolsEnabled: false,
    ...overrides,
  };
}

const GEN_REPLY = {
  reply: '好的，为您介绍～',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'MEDIUM',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
  recommendedProductId: undefined,
  escalationReason: undefined,
  references: ['https://kb.example.com/a'],
};

describe('ConversationEngine 意图路由语义归一', () => {
  it('OFF_TOPIC → off_topic 短路，不检索不生成', async () => {
    const deps = makeDeps();
    const turn = await new ConversationEngine(deps).execute(
      makeInput({ route: { intent: 'OFF_TOPIC', confidence: 0.8 } }),
    );
    expect(turn.kind).toBe('off_topic');
    expect(turn.escalateToHuman).toBe(false);
    expect(deps.knowledge.retrieve).not.toHaveBeenCalled();
    expect(deps.agent.generate).not.toHaveBeenCalled();
    expect(deps.kernel.singleGenerate).not.toHaveBeenCalled();
  });

  it('SALES 命中商品且未发过卡且客户消息有商品词汇证据 → product_card 短路', async () => {
    const deps = makeDeps();
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        route: { intent: 'SALES', confidence: 0.9, product: { id: 'p1', name: '洁面', slug: 's' } },
        salesCardAlreadySent: false,
        messages: [{ role: 'user', content: '我要买洁面' }],
      }),
    );
    expect(turn.kind).toBe('product_card');
    expect(deps.agent.generate).not.toHaveBeenCalled();
  });

  it('SALES 命中商品但客户消息无商品词汇证据 → 落回生成（防替客户选品）', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        route: {
          intent: 'SALES',
          confidence: 0.9,
          product: { id: 'p1', name: '修护面霜', slug: 'repair-cream' },
        },
        salesCardAlreadySent: false,
        messages: [{ role: 'user', content: '干皮适用的有什么推荐' }],
      }),
    );
    // 消息与商品名无词汇交集 → 不短路发卡，先文字探需
    expect(turn.kind).toBe('generate');
    expect(deps.kernel.singleGenerate).toHaveBeenCalledTimes(1);
  });

  it('SALES 已发过卡 → 落回生成全流程', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        route: { intent: 'SALES', confidence: 0.9, product: { id: 'p1', name: '洁面', slug: 's' } },
        salesCardAlreadySent: true,
        toolsEnabled: false,
      }),
    );
    expect(turn.kind).toBe('generate');
    expect(deps.kernel.singleGenerate).toHaveBeenCalledTimes(1);
  });

  it('AFTERSALE → escalate，reason 带意图名；无 route（mall）直走生成', async () => {
    const deps = makeDeps();
    const t1 = await new ConversationEngine(deps).execute(
      makeInput({ route: { intent: 'AFTERSALE', confidence: 0.7 } }),
    );
    expect(t1.kind).toBe('escalate');
    expect(t1.escalationReason).toBe('意图识别: AFTERSALE');
    expect(deps.kernel.singleGenerate).not.toHaveBeenCalled();

    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    const t2 = await new ConversationEngine(deps).execute(makeInput({ toolsEnabled: false }));
    expect(t2.kind).toBe('generate');
  });
});

describe('ConversationEngine 三级降级链', () => {
  it('工具循环成功：透传 toolTrace/references，不降级', async () => {
    const deps = makeDeps();
    deps.agent.generate.mockResolvedValue({ ...GEN_REPLY, toolTrace: ['query_my_orders'] });
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        toolsEnabled: true,
        identity: { channel: 'WECHAT_KF', sessionId: 's1', userId: null, contactId: 'c1' },
      }),
    );
    expect(turn.degradedFromTools).toBe(false);
    expect(turn.toolTrace).toEqual(['query_my_orders']);
    expect(deps.kernel.singleGenerate).not.toHaveBeenCalled();
  });

  it('工具循环失败 → 单次生成；单次也失败 → 固定兜底', async () => {
    const deps = makeDeps();
    deps.agent.generate.mockRejectedValue(new Error('boom'));
    deps.kernel.singleGenerate.mockRejectedValue(new Error('llm down'));
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        toolsEnabled: true,
        identity: { channel: 'WECHAT_KF', sessionId: 's1', userId: null, contactId: 'c1' },
      }),
    );
    expect(turn.degradedFromTools).toBe(true);
    expect(turn.reply).toBe('兜底话术');
    expect(deps.kernel.fallbackResponse).toHaveBeenCalledTimes(1);
  });

  it('toolsEnabled=false 或缺 identity：直走单次生成，不触工具循环', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    await new ConversationEngine(deps).execute(
      makeInput({ toolsEnabled: true, identity: undefined }),
    );
    expect(deps.agent.generate).not.toHaveBeenCalled();
    expect(deps.kernel.singleGenerate).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationEngine 状态机与合规', () => {
  it('newState 经 kernel.validateTransition 校验后输出', async () => {
    const deps = makeDeps();
    deps.kernel.validateTransition.mockReturnValue('GREETING'); // 模拟非法建议落回
    deps.kernel.singleGenerate.mockResolvedValue({ ...GEN_REPLY, newState: 'CONVERTED' });
    const turn = await new ConversationEngine(deps).execute(makeInput());
    expect(turn.newState).toBe('GREETING');
  });

  it('escalateToHuman=true 时透传 flag 与 reason，不做合规短路改写', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue({
      ...GEN_REPLY,
      escalateToHuman: true,
      escalationReason: '客户要求人工',
    });
    const turn = await new ConversationEngine(deps).execute(makeInput());
    expect(turn.escalateToHuman).toBe(true);
    expect(turn.complianceBlocked).toBe(false);
    expect(deps.compliance.check).toHaveBeenCalledTimes(1);
  });

  it('合规命中：reply 替换兜底话术 + complianceBlocked + reason 记命中词', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    deps.compliance.check.mockReturnValue({ ok: false, words: ['最好', '根治'] });
    const turn = await new ConversationEngine(deps).execute(makeInput());
    expect(turn.complianceBlocked).toBe(true);
    expect(turn.reply).toBe('合规兜底话术');
    expect(turn.escalationReason).toBe('合规拦截: 最好,根治');
  });
});

describe('ConversationEngine 知识检索', () => {
  it('query 取最近一条用户消息；检索失败降级为空不阻断生成', async () => {
    const deps = makeDeps();
    deps.knowledge.retrieve.mockRejectedValue(new Error('kb down'));
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    const turn = await new ConversationEngine(deps).execute(
      makeInput({
        messages: [
          { role: 'assistant', content: '你好' },
          { role: 'user', content: '有什么优惠' },
        ],
      }),
    );
    expect(deps.knowledge.retrieve).toHaveBeenCalledWith('有什么优惠');
    expect(turn.kind).toBe('generate');
    expect(turn.knowledgeHits).toEqual([]);
  });

  it('retrievalQueryOverride 优先于用户消息（mall 页面上下文增强）', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    await new ConversationEngine(deps).execute(
      makeInput({ retrievalQueryOverride: '修护面霜 成分' }),
    );
    expect(deps.knowledge.retrieve).toHaveBeenCalledWith('修护面霜 成分');
  });

  it('knowledgeRefs 注入生成上下文；无命中时不注入', async () => {
    const deps = makeDeps();
    deps.knowledge.retrieve.mockResolvedValue([{ title: 't', content: 'c' }]);
    deps.knowledge.formatForPrompt.mockReturnValue('- 【FAQ】t：c');
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    await new ConversationEngine(deps).execute(makeInput());
    expect(deps.kernel.singleGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ knowledgeRefs: '- 【FAQ】t：c' }),
    );

    const deps2 = makeDeps();
    deps2.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    await new ConversationEngine(deps2).execute(makeInput());
    expect(deps2.kernel.singleGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ knowledgeRefs: undefined }),
    );
  });
});

describe('ConversationTurn 出参契约', () => {
  it('references/toolCalls 空缺省收敛为数组；confidence/intentLevel 透传', async () => {
    const deps = makeDeps();
    deps.kernel.singleGenerate.mockResolvedValue(GEN_REPLY);
    const turn = await new ConversationEngine(deps).execute(makeInput());
    expect(turn.references).toEqual(['https://kb.example.com/a']);
    expect(turn.toolCalls).toEqual([]);
    expect(turn.toolTrace).toEqual([]);
    expect(turn.confidence).toBe(0.9);
    expect(turn.intentLevel).toBe('MEDIUM');
    expect(turn.sendPaymentLink).toBe(false);
    expect(turn.recommendedProductId).toBeUndefined();
  });
});
