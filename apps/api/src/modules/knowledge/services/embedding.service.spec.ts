import { describe, expect, it, vi } from 'vitest';
import { EmbeddingService } from './embedding.service';

/** EMBEDDING_LLM_CONFIG_ID 绑定链（行连接优先）→ 历史 EMBEDDING_* 全局键（deprecated）→ 未配置 */
function createService(overrides: Record<string, any> = {}) {
  const prisma = {
    llmConfig: {
      findUnique: vi.fn(async () => overrides.llmConfig ?? null),
    },
  };
  const settings = {
    get: vi.fn((key: string) => overrides.settings?.[key]),
  };
  return {
    service: new EmbeddingService(settings as any, prisma as any),
    prisma,
    settings,
  };
}

const BOUND_CFG = {
  id: 'cfg1',
  enabled: true,
  apiUrl: 'https://embed.example.com/v1',
  apiKey: 'sk-embed',
  model: 'row-default-embed',
};

const LEGACY = {
  EMBEDDING_API_URL: 'https://legacy.example.com/v1',
  EMBEDDING_API_KEY: 'sk-legacy',
  EMBEDDING_MODEL: 'legacy-model',
};

describe('EmbeddingService 配置链', () => {
  it('向量接入指向有效行 → 启用；模型 = EMBEDDING_MODEL 覆盖 > 接入默认模型', async () => {
    const { service, prisma } = createService({
      llmConfig: BOUND_CFG,
      settings: { EMBEDDING_LLM_CONFIG_ID: 'cfg1' },
    });
    expect(await service.isConfigured()).toBe(true);
    expect(await service.getModel()).toBe('row-default-embed');
    expect(prisma.llmConfig.findUnique).toHaveBeenCalledWith({ where: { id: 'cfg1' } });

    const { service: s2 } = createService({
      llmConfig: BOUND_CFG,
      settings: { EMBEDDING_LLM_CONFIG_ID: 'cfg1', EMBEDDING_MODEL: 'override-embed' },
    });
    expect(await s2.getModel()).toBe('override-embed');
  });

  it('向量接入停用 → 回退历史 EMBEDDING_* 全局键', async () => {
    const { service } = createService({
      llmConfig: { ...BOUND_CFG, enabled: false },
      settings: { EMBEDDING_LLM_CONFIG_ID: 'cfg1', ...LEGACY },
    });
    expect(await service.isConfigured()).toBe(true);
    expect(await service.getModel()).toBe('legacy-model');
  });

  it('绑定行缺少地址/密钥 → 回退历史配置；全空 → 未配置（纯关键词模式）', async () => {
    const { service } = createService({
      llmConfig: { ...BOUND_CFG, apiUrl: '', apiKey: '' },
      settings: { EMBEDDING_LLM_CONFIG_ID: 'cfg1', ...LEGACY },
    });
    expect(await service.isConfigured()).toBe(true);

    const { service: s2 } = createService({ settings: {} });
    expect(await s2.isConfigured()).toBe(false);
    expect(await s2.getModel()).toBeNull();
  });
});
