import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { CopilotContext, CopilotLlmService } from './copilot-llm.service';

function sseStream(chunks: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

const config = {
  get: (key: string, def?: string) =>
    ({ LLM_API_URL: 'http://llm', LLM_API_KEY: 'key', LLM_MODEL: 'm' })[key] ?? def,
} as any;

const productService = {
  findActive: async () => [],
  formatForPrompt: () => '（无）',
} as any;

/** 场景解析用：默认无 AgentProfile（resolver 静默回落全局） */
const prismaMock = {
  agentProfile: { findUnique: async () => null },
} as any;

/** 构造：resolver 与被测服务共享同一组 prisma/settings mock（LLM 请求经真实 LlmClientService 发出，stub global.fetch 在 wire 层断言） */
function createService(prisma: any = prismaMock, settings: any = config) {
  const resolver = new AgentResolverService(prisma, settings);
  return new CopilotLlmService(settings, productService, resolver, new LlmClientService(settings));
}

const ctx: CopilotContext = {
  contactNickname: '王女士',
  intentLevel: 'HIGH',
  tags: ['复购常客'],
  recentMessages: [{ role: 'user', content: '怎么买' }],
};

describe('CopilotLlmService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('streamStrategy 解析 SSE delta 并拼接', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"，世界"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    })) as any;

    const service = createService();
    const out: string[] = [];
    for await (const delta of service.streamStrategy('A_RATIONAL', ctx)) out.push(delta);
    expect(out.join('')).toBe('你好，世界');
  });

  it('streamStrategy 遇非 2xx 抛错', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => 'unauthorized',
    })) as any;
    const service = createService();
    await expect(async () => {
      for await (const _ of service.streamStrategy('A_RATIONAL', ctx)) void _;
    }).rejects.toThrow(/401/);
  });

  it('classifyIntent 解析 JSON 且校准越界值', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '{"category":"OBJECTION_PRICE","psychology":{"anxiety":1.5,"priceSensitivity":0.8,"trust":-0.2}}',
            },
          },
        ],
      }),
    })) as any;

    const service = createService();
    const result = await service.classifyIntent(ctx);
    expect(result.category).toBe('OBJECTION_PRICE');
    expect(result.psychology.anxiety).toBe(1); // clamp 上界
    expect(result.psychology.trust).toBe(0); // clamp 下界
    expect(result.psychology.priceSensitivity).toBe(0.8);
  });

  it('classifyIntent 非法 category 回退 GENERAL', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"category":"NONSENSE","psychology":{}}' } }],
      }),
    })) as any;
    const service = createService();
    const result = await service.classifyIntent(ctx);
    expect(result.category).toBe('GENERAL');
  });

  it('未配置 LLM 时 classifyIntent 返回默认、streamStrategy 抛错', async () => {
    const noCfg = { get: (_k: string, def?: string) => def } as any;
    const service = createService(prismaMock, noCfg);
    expect(service.isConfigured()).toBe(false);
    const result = await service.classifyIntent(ctx);
    expect(result.category).toBe('GENERAL');
    await expect(async () => {
      for await (const _ of service.streamStrategy('A_RATIONAL', ctx)) void _;
    }).rejects.toThrow(/未配置/);
  });

  it('streamStrategy 走 AgentProfile 场景配置（LlmConfig 优先 + 人设叠加 + 模型覆盖链）', async () => {
    const scenePrisma = {
      agentProfile: {
        findUnique: async () => ({ enabled: true, llmConfigId: 'c1', personaPrompt: '语气俏皮' }),
      },
      llmConfig: {
        findUnique: async () => ({
          enabled: true,
          apiUrl: 'http://scene-llm',
          apiKey: 'sk-scene',
          model: 'scene-model',
        }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      body: sseStream(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: [DONE]\n\n']),
    })) as any;

    const service = createService(scenePrisma);
    for await (const _ of service.streamStrategy('A_RATIONAL', ctx)) void _;

    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe('http://scene-llm/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('scene-model'); // 场景未配 llmModel → 用 llmConfig.model
    expect(init.headers.Authorization).toBe('Bearer sk-scene');
    expect(body.messages[0].content).toContain('语气俏皮'); // persona append 在骨架尾部
    expect(body.messages[0].content).toContain('只输出发给客户的话术正文'); // 代码骨架协议段保留
  });

  it('streamStrategy 模型覆盖链：profile.llmModel > llmConfig.model', async () => {
    const scenePrisma = {
      agentProfile: {
        findUnique: async () => ({
          enabled: true,
          llmConfigId: 'c1',
          llmModel: 'override-model',
        }),
      },
      llmConfig: {
        findUnique: async () => ({
          enabled: true,
          apiUrl: 'http://scene-llm',
          apiKey: 'sk-scene',
          model: 'scene-model',
        }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      body: sseStream(['data: [DONE]\n\n']),
    })) as any;

    const service = createService(scenePrisma);
    for await (const _ of service.streamStrategy('A_RATIONAL', ctx)) void _;

    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.model).toBe('override-model');
  });

  it('streamStrategy 温度覆盖：profile.llmTemperature 生效', async () => {
    const scenePrisma = {
      agentProfile: {
        findUnique: async () => ({ enabled: true, llmTemperature: 0.9 }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      body: sseStream(['data: [DONE]\n\n']),
    })) as any;

    const service = createService(scenePrisma);
    for await (const _ of service.streamStrategy('A_RATIONAL', ctx)) void _;

    expect(JSON.parse((global.fetch as any).mock.calls[0][1].body).temperature).toBe(0.9);
  });

  it('generateUserTags 走 contact_tags 场景且停用的 AgentProfile 回落全局', async () => {
    const scenePrisma = {
      agentProfile: { findUnique: async () => ({ enabled: false, llmConfigId: 'c1' }) },
      llmConfig: {
        findUnique: async () => ({ enabled: true, apiUrl: 'http://x', apiKey: 'k', model: 'm2' }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"tags":["咖啡爱好者"]}' } }],
      }),
    })) as any;

    const service = createService(scenePrisma);
    const tags = await service.generateUserTags(ctx);
    expect(tags).toEqual(['咖啡爱好者']);
    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe('http://llm/chat/completions'); // 全局
    expect(JSON.parse(init.body).model).toBe('m'); // 全局模型
  });

  it('generateUserTags 走 contact_tags 关联的 LlmConfig', async () => {
    const scenePrisma = {
      agentProfile: {
        findUnique: async () => ({ enabled: true, llmConfigId: 'c1' }),
      },
      llmConfig: {
        findUnique: async () => ({
          enabled: true,
          apiUrl: 'http://tags-llm',
          apiKey: 'sk-tags',
          model: 'tags-model',
        }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"tags":["新手妈妈","注重成分"]}' } }],
      }),
    })) as any;

    const service = createService(scenePrisma);
    await service.generateUserTags(ctx);

    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe('http://tags-llm/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-tags');
    expect(JSON.parse(init.body).model).toBe('tags-model');
  });

  it('classifyIntent 是内部分析调用：场景已配 LlmConfig 时仍打全局', async () => {
    const scenePrisma = {
      agentProfile: {
        findUnique: async () => ({ enabled: true, llmConfigId: 'c1' }),
      },
      llmConfig: {
        findUnique: async () => ({
          enabled: true,
          apiUrl: 'http://scene-llm',
          apiKey: 'sk-scene',
          model: 'scene-model',
        }),
      },
    } as any;
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"category":"GENERAL","psychology":{}}' } }],
      }),
    })) as any;

    const service = createService(scenePrisma);
    await service.classifyIntent(ctx);

    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe('http://llm/chat/completions'); // 全局，不走场景
    expect(JSON.parse(init.body).model).toBe('m');
    expect(JSON.parse(init.body).temperature).toBe(0.3); // 内部分析固定低温
  });
});
