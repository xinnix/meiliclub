import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { MomentLlmService } from './moment-llm.service';

/**
 * MomentLlmService 生成链路测试（LLM 请求经真实 LlmClientService 发出，
 * stub global.fetch 在 wire 层断言）。
 */

const LLM_JSON = JSON.stringify({
  variants: ['文案一', '文案二', '文案三'],
  imageHint: '产品摆拍',
});

function createService(
  profile: Record<string, unknown> | null = null,
  llmConfig: Record<string, unknown> | null = null,
) {
  const prisma = {
    agentProfile: { findUnique: vi.fn().mockResolvedValue(profile) },
    llmConfig: { findUnique: vi.fn().mockResolvedValue(llmConfig) },
    product: { findUnique: vi.fn().mockResolvedValue({ name: '净水器', description: '好水' }) },
  };
  const settings = {
    get: (key: string) =>
      ({ LLM_API_URL: 'http://global-llm', LLM_API_KEY: 'sk-global', LLM_MODEL: 'global-model' })[
        key
      ],
  };
  const resolver = new AgentResolverService(prisma as any, settings as any);
  const service = new MomentLlmService(
    prisma as any,
    resolver,
    { retrieve: vi.fn().mockResolvedValue([]) } as any,
    { getSection: () => '' } as any,
    new LlmClientService(settings as any),
  );
  return { service, prisma };
}

const INPUT = { purpose: '618 造势', productId: 'p1' } as any;

describe('MomentLlmService.generateCopy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('成功：解析 3 版文案；请求体带 json_object + thinking + 场景连接', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: LLM_JSON } }] }),
    })) as any;

    const { service } = createService(
      { enabled: true, llmConfigId: 'c1', personaPrompt: '语气种草', thinkingEnabled: true },
      { enabled: true, apiUrl: 'http://scene-llm', apiKey: 'sk-scene', model: 'scene-model' },
    );
    const result = await service.generateCopy(INPUT);

    expect(result.variants).toHaveLength(3);
    expect(result.imageHint).toBe('产品摆拍');

    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe('http://scene-llm/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('scene-model');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.messages[0].content).toContain('语气种草');
    expect(body.messages[0].content).toContain('朋友圈文案助手'); // 代码骨架协议段保留
  });

  it('LLM 失败 → BusinessException（MOMENT_COPY_GENERATE_FAILED），错误不外泄', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false,
      status: 500,
      text: async () => 'boom',
    })) as any;

    const { service } = createService();
    await expect(service.generateCopy(INPUT)).rejects.toMatchObject({
      errorCode: 'MOMENT_COPY_GENERATE_FAILED',
    });
  });

  it('场景未配置连接 → BusinessException（LLM_NOT_CONFIGURED），不打 fetch', async () => {
    global.fetch = vi.fn() as any;
    // 全局也无配置：resolver 完全无可用连接
    const prisma = {
      agentProfile: { findUnique: vi.fn().mockResolvedValue(null) },
      llmConfig: { findUnique: vi.fn().mockResolvedValue(null) },
      product: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const settings = { get: () => undefined };
    const resolver = new AgentResolverService(prisma as any, settings as any);
    const service = new MomentLlmService(
      prisma as any,
      resolver,
      { retrieve: vi.fn().mockResolvedValue([]) } as any,
      { getSection: () => '' } as any,
      new LlmClientService(settings as any),
    );
    await expect(service.generateCopy(INPUT)).rejects.toMatchObject({
      errorCode: 'LLM_NOT_CONFIGURED',
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('variants 为空 → 视为生成失败（BusinessException）', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"variants":[],"imageHint":""}' } }],
      }),
    })) as any;

    const { service } = createService();
    await expect(service.generateCopy(INPUT)).rejects.toMatchObject({
      errorCode: 'MOMENT_COPY_GENERATE_FAILED',
    });
  });
});
