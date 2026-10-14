import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { SalesLlmService } from './sales-llm.service';

/**
 * SalesLlmService × AgentResolver 的装配（wiring）测试。
 * 解析链本身的语义（全局兜底 / LlmConfig 优先 / 覆盖链 / 停用回落 / 异常降级）
 * 归属 agent-resolver.service.spec.ts，此处只验证 generateReply 正确消费 resolve 结果。
 * LLM 请求经共享 LlmClientService.chatJson 发出（stub global.fetch 在 wire 层断言）；
 * chatJson 的请求体组装语义归属 llm-client.service.spec.ts。
 */

const CTX = {
  sessionState: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  messages: [{ role: 'user' as const, content: '你好' }],
};

const LLM_REPLY = JSON.stringify({
  reply: '你好呀',
  newState: 'GREETING',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
});

function createService(overrides: Record<string, any> = {}) {
  const prisma = {
    agentProfile: {
      findUnique: vi.fn().mockResolvedValue(overrides.profile ?? null),
    },
    llmConfig: {
      findUnique: vi.fn().mockResolvedValue(overrides.llmConfig ?? null),
    },
  };
  const settings = {
    get: vi.fn((key: string) => overrides.settings?.[key]),
  };
  const productService = {
    findActive: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn(() => '- 测试产品'),
  };
  const agentResolver = new AgentResolverService(prisma as any, settings as any);
  return {
    service: new SalesLlmService(
      prisma as any,
      settings as any,
      productService as any,
      agentResolver,
      { getSection: () => '' } as any,
      new LlmClientService(settings as any),
    ),
    prisma,
    settings,
  };
}

/** stub global.fetch 记录请求并返回固定 OpenAI 形状响应 */
function stubFetch() {
  const calls: Array<{ url: string; body: any }> = [];
  const fn = vi.fn(async (url: string, init?: any) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { role: 'assistant', content: LLM_REPLY } }],
      }),
    };
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

describe('SalesLlmService.generateReply 装配 AgentResolver', () => {
  beforeEach(() => stubFetch());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('端到端冒烟：场景关联 LlmConfig → generateReply 打到该接入', async () => {
    const { service } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1', personaPrompt: '称呼宝子' },
      llmConfig: {
        id: 'cfg1',
        enabled: true,
        apiUrl: 'https://llmconfig.example.com',
        apiKey: 'sk-cfg',
        model: 'llmconfig-model',
      },
      settings: {
        LLM_API_URL: 'https://global.example.com',
        LLM_API_KEY: 'sk-global',
        LLM_MODEL: 'global-model',
      },
    });
    const res = await service.generateReply(CTX);

    expect(res.reply).toBe('你好呀');
    const calls = (global.fetch as any).mock.calls;
    expect(calls[0][0]).toBe('https://llmconfig.example.com/chat/completions');
    const body = JSON.parse(calls[0][1].body);
    expect(body.model).toBe('llmconfig-model');
    expect(calls[0][1].headers.Authorization).toBe('Bearer sk-cfg');
    // persona 叠加段进入 system prompt
    expect(body.messages[0].content).toContain('称呼宝子');
  });

  it('温度覆盖：profile.llmTemperature 生效；未设时用调用方默认 0.7', async () => {
    const { service } = createService({
      profile: { enabled: true, llmTemperature: 0.9 },
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await service.generateReply(CTX);
    expect(JSON.parse((global.fetch as any).mock.calls[0][1].body).temperature).toBe(0.9);

    const { service: s2 } = createService({
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await s2.generateReply(CTX);
    expect(JSON.parse((global.fetch as any).mock.calls[1][1].body).temperature).toBe(0.7);
  });

  it('profile 复用一次查询（generateReply 内 agentProfile.findUnique 仅 1 次）', async () => {
    const { service, prisma } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1', personaPrompt: '称呼宝子' },
      llmConfig: { id: 'cfg1', enabled: true, apiUrl: 'https://x.com', apiKey: 'k', model: 'm' },
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await service.generateReply(CTX);

    expect(prisma.agentProfile.findUnique).toHaveBeenCalledTimes(1);
  });

  it('thinkingEnabled=false → 请求体带 thinking.type=disabled', async () => {
    const { service } = createService({
      profile: { enabled: true, thinkingEnabled: false },
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await service.generateReply(CTX);
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('thinkingEnabled=true → 请求体带 thinking.type=enabled', async () => {
    const { service } = createService({
      profile: { enabled: true, thinkingEnabled: true },
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await service.generateReply(CTX);
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.thinking).toEqual({ type: 'enabled' });
  });

  it('thinkingEnabled=null → 不带 thinking（跟随模型默认）', async () => {
    const { service } = createService({
      profile: { enabled: true, thinkingEnabled: null },
      settings: { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' },
    });
    await service.generateReply(CTX);
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.thinking).toBeUndefined();
  });

  it('连接缺失（无全局无场景）→ throw 走 fallback（不炸接待）', async () => {
    const { service } = createService({});
    await expect(service.generateReply(CTX)).rejects.toThrow(/LLM_API_URL 或 LLM_API_KEY 未配置/);
  });
});
