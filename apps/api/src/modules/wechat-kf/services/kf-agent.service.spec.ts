import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KfAgentService, type KfAgentIdentity } from './kf-agent.service';
import type { SalesLlmContext } from './sales-llm.service';

/**
 * KF 非流式受限工具循环测试：两轮收敛（tool_calls → JSON 契约）、
 * 轮数/开关/空注册表守卫 throw（调用方回退单次生成）、协议段 append 不破坏 JSON 契约。
 */

const IDENTITY: KfAgentIdentity = {
  externalUserId: 'wo_c1',
  contactId: 'contact_1',
  userId: 'user_1',
};

const BASE_CTX: SalesLlmContext = {
  sessionState: 'NEEDS_DISCOVERY',
  intentLevel: 'MEDIUM',
  turnCount: 2,
  messages: [
    { role: 'user', content: '我的订单发货了吗' },
    { role: 'assistant', content: '请稍等，我帮您查询' },
    { role: 'user', content: '好的' },
  ],
};

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'query_my_orders',
      description: '查我的订单',
      parameters: { type: 'object', properties: {} },
    },
  },
];

function makeDeps() {
  const salesLlm = {
    buildSystemPrompt: vi.fn().mockResolvedValue('你是 AI 销售助手…输出 JSON：{"reply":"..."}'),
    buildChatMessages: vi.fn(
      (systemPrompt: string, history: { role: string; content: string }[]) => [
        { role: 'system', content: systemPrompt },
        ...history,
      ],
    ),
    parseResponse: vi.fn((raw: string) => {
      const p = JSON.parse(raw);
      if (!p.reply) throw new Error('LLM 响应缺少 reply 字段');
      return p;
    }),
  };
  const llmClient = { chatWithTools: vi.fn() };
  const agentResolver = {
    resolve: vi.fn().mockResolvedValue({
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
      model: 'test-model',
      thinkingParam: null,
      temperature: undefined,
      profile: null,
    }),
  };
  const settings = {
    get: vi.fn((key: string) => (key === 'LLM_MAX_HISTORY_MESSAGES' ? '20' : undefined)),
  };
  const registry = {
    toToolSpecs: vi.fn().mockReturnValue(TOOLS),
    execute: vi.fn().mockResolvedValue({
      ok: true,
      content: '{"total":1,"items":[{"orderNo":"NO1","shipNo":"ZTO123"}]}',
      result: { total: 1 },
    }),
  };
  const service = new KfAgentService(
    salesLlm as any,
    llmClient as any,
    agentResolver as any,
    settings as any,
    registry as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, salesLlm, llmClient, agentResolver, settings, registry };
}

describe('KfAgentService.generateReplyWithTools', () => {
  let deps: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    deps = makeDeps();
  });

  it('第 1 轮 tool_calls → 注册表执行（ctx 注入顾客身份）→ 第 2 轮 JSON → 返回契约 + toolTrace', async () => {
    deps.llmClient.chatWithTools
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'call_1', name: 'query_my_orders', arguments: '{"limit":5}' }],
        finishReason: 'tool_calls',
        reasoningContent: 'The user asks about shipping. Query orders.',
      })
      .mockResolvedValueOnce({
        content:
          '{"reply":"您的订单已由中通发出，单号 ZTO123。","newState":"PRODUCT_MATCH","intentLevel":"HIGH","sendPaymentLink":false,"escalateToHuman":false,"confidence":0.9,"references":[]}',
        toolCalls: [],
        finishReason: 'stop',
        reasoningContent: null,
      });

    const r = await deps.service.generateReplyWithTools(BASE_CTX, IDENTITY);
    expect(r.reply).toContain('中通');
    expect(r.toolTrace).toEqual(['query_my_orders']);

    // 注册表收到服务端硬绑定身份（adminId 槽位 + contactId/userId）
    expect(deps.registry.execute).toHaveBeenCalledWith(
      'query_my_orders',
      { limit: 5 },
      {
        adminId: 'kf:wo_c1',
        externalUserId: 'wo_c1',
        contactId: 'contact_1',
        userId: 'user_1',
      },
    );

    // 第 2 轮消息含 assistant(tool_calls，带 reasoning_content) 与 tool 回填
    const secondCallMessages = deps.llmClient.chatWithTools.mock.calls[1][0].messages;
    expect(secondCallMessages).toHaveLength(6); // system + 3 history + assistant(tool_calls) + tool
    expect(secondCallMessages[4].role).toBe('assistant');
    expect(secondCallMessages[4]).toMatchObject({
      reasoning_content: 'The user asks about shipping. Query orders.',
    });
    expect((secondCallMessages[4] as any).tool_calls[0].id).toBe('call_1');
    expect(secondCallMessages[5]).toMatchObject({ role: 'tool', tool_call_id: 'call_1' });
  });

  it('直接输出 JSON（不调工具）→ 返回契约，toolTrace 为空数组', async () => {
    deps.llmClient.chatWithTools.mockResolvedValueOnce({
      content: '{"reply":"您好","newState":"GREETING","intentLevel":"LOW","confidence":0.5}',
      toolCalls: [],
      finishReason: 'stop',
    });
    const r = await deps.service.generateReplyWithTools(BASE_CTX, IDENTITY);
    expect(r.reply).toBe('您好');
    expect(r.toolTrace).toEqual([]);
  });

  it('systemPrompt = 骨架 + 工具协议段（JSON 契约与工具规则共存，不互相改坏）', async () => {
    deps.llmClient.chatWithTools.mockResolvedValueOnce({
      content: '{"reply":"ok","newState":"GREETING","intentLevel":"LOW","confidence":0.5}',
      toolCalls: [],
      finishReason: 'stop',
    });
    await deps.service.generateReplyWithTools(BASE_CTX, IDENTITY);

    const systemPrompt = deps.salesLlm.buildChatMessages.mock.calls[0][0] as string;
    expect(systemPrompt).toContain('自助查询工具');
    expect(systemPrompt).toContain('query_my_orders');
    expect(systemPrompt).toContain('references');
    expect(systemPrompt).toContain('禁止凭记忆编造');
    // 骨架的 JSON 协议段仍在尾部之上未被替换
    expect(systemPrompt).toContain('{"reply":"..."}');
  });

  it('每轮都 tool_calls → 轮数耗尽 throw（调用方回退单次生成）', async () => {
    deps.llmClient.chatWithTools.mockResolvedValue({
      content: null,
      toolCalls: [{ id: 'call_x', name: 'query_my_orders', arguments: '{}' }],
      finishReason: 'tool_calls',
    });
    await expect(deps.service.generateReplyWithTools(BASE_CTX, IDENTITY)).rejects.toThrow(
      '轮数达上限',
    );
    expect(deps.llmClient.chatWithTools).toHaveBeenCalledTimes(3); // MAX_TURNS = 3
  });

  it('最终输出非 JSON → throw', async () => {
    deps.llmClient.chatWithTools
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'call_1', name: 'query_my_orders', arguments: '{}' }],
        finishReason: 'tool_calls',
      })
      .mockResolvedValueOnce({
        content: '抱歉，我没有查到您的订单信息呢。', // 纯文本，非 JSON
        toolCalls: [],
        finishReason: 'stop',
      });
    await expect(deps.service.generateReplyWithTools(BASE_CTX, IDENTITY)).rejects.toThrow();
  });

  it('KF_TOOLS_ENABLED=false → 快速 throw（不调 LLM）', async () => {
    deps.settings.get = vi.fn((key: string) => (key === 'KF_TOOLS_ENABLED' ? 'false' : undefined));
    await expect(deps.service.generateReplyWithTools(BASE_CTX, IDENTITY)).rejects.toThrow(
      'KF_TOOLS_ENABLED',
    );
    expect(deps.llmClient.chatWithTools).not.toHaveBeenCalled();
  });

  it('注册表为空 → throw', async () => {
    deps.registry.toToolSpecs.mockReturnValue([]);
    await expect(deps.service.generateReplyWithTools(BASE_CTX, IDENTITY)).rejects.toThrow(
      '工具注册表为空',
    );
  });

  it('连接未配置 → throw（回退链兜底）', async () => {
    deps.agentResolver.resolve.mockResolvedValue({ apiUrl: null, apiKey: null });
    await expect(deps.service.generateReplyWithTools(BASE_CTX, IDENTITY)).rejects.toThrow(
      'LLM_API_URL',
    );
  });

  it('arguments 非法 JSON → 喂原串给注册表（zod 校验失败自纠语义）', async () => {
    deps.llmClient.chatWithTools
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'call_1', name: 'query_my_orders', arguments: '{"limit": oops}' }],
        finishReason: 'tool_calls',
      })
      .mockResolvedValueOnce({
        content: '{"reply":"ok","newState":"GREETING","intentLevel":"LOW","confidence":0.5}',
        toolCalls: [],
        finishReason: 'stop',
      });
    await deps.service.generateReplyWithTools(BASE_CTX, IDENTITY);
    expect(deps.registry.execute).toHaveBeenCalledWith(
      'query_my_orders',
      '{"limit": oops}',
      expect.anything(),
    );
  });
});
