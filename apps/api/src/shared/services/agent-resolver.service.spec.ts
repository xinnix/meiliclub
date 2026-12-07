import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from './agent-resolver.service';

function createService(overrides: Record<string, any> = {}) {
  const prisma = {
    agentProfile: {
      findUnique: vi.fn(async () => overrides.profile ?? null),
    },
    llmConfig: {
      findUnique: vi.fn(async () => overrides.llmConfig ?? null),
    },
  };
  if (overrides.agentProfileError) {
    prisma.agentProfile.findUnique = vi.fn().mockRejectedValue(overrides.agentProfileError);
  }
  if (overrides.llmConfigError) {
    prisma.llmConfig.findUnique = vi.fn().mockRejectedValue(overrides.llmConfigError);
  }
  const settings = {
    get: vi.fn((key: string) => overrides.settings?.[key]),
  };
  return {
    service: new AgentResolverService(prisma as any, settings as any),
    prisma,
    settings,
  };
}

const GLOBAL = {
  LLM_API_URL: 'https://global.example.com',
  LLM_API_KEY: 'sk-global',
  LLM_MODEL: 'global-model',
};

const VALID_CFG = {
  id: 'cfg1',
  enabled: true,
  apiUrl: 'https://llmconfig.example.com',
  apiKey: 'sk-cfg',
  model: 'llmconfig-model',
};

describe('AgentResolverService.resolve', () => {
  afterEach(() => vi.restoreAllMocks());

  it('无 profile → 全局参数 + enabled:false + model 兜底链', async () => {
    const { service, prisma } = createService({
      settings: { LLM_API_URL: GLOBAL.LLM_API_URL, LLM_API_KEY: GLOBAL.LLM_API_KEY },
    });
    const r = await service.resolve('kf_reception');

    expect(prisma.agentProfile.findUnique).toHaveBeenCalledWith({
      where: { sceneKey: 'kf_reception' },
    });
    expect(r.enabled).toBe(false);
    expect(r.apiUrl).toBe(GLOBAL.LLM_API_URL);
    expect(r.apiKey).toBe(GLOBAL.LLM_API_KEY);
    expect(r.model).toBe('deepseek-chat'); // 无 LLM_MODEL → 兜底
    expect(r.source).toBe('global');
    expect(r.thinkingParam).toBeNull();
    expect(r.temperature).toBeNull();
    expect(r.profile).toBeNull();
  });

  it('关联启用的 LlmConfig → 三件套 + source=llm_config', async () => {
    const { service, prisma } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1' },
      llmConfig: VALID_CFG,
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');

    expect(prisma.llmConfig.findUnique).toHaveBeenCalledWith({ where: { id: 'cfg1' } });
    expect(r.enabled).toBe(true);
    expect(r.apiUrl).toBe(VALID_CFG.apiUrl);
    expect(r.apiKey).toBe(VALID_CFG.apiKey);
    expect(r.model).toBe(VALID_CFG.model);
    expect(r.source).toBe('llm_config');
  });

  it('模型覆盖链：profile.llmModel > llmConfig.model > 全局', async () => {
    const { service } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1', llmModel: 'override-model' },
      llmConfig: VALID_CFG,
      settings: GLOBAL,
    });
    expect((await service.resolve('kf_reception')).model).toBe('override-model');

    const { service: s2 } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1' },
      llmConfig: VALID_CFG,
      settings: GLOBAL,
    });
    expect((await s2.resolve('kf_reception')).model).toBe('llmconfig-model');
  });

  it('LlmConfig 停用或配置不全 → 回落全局 + enabled 仍为 true', async () => {
    const { service } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1' },
      llmConfig: { ...VALID_CFG, enabled: false },
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.apiUrl).toBe(GLOBAL.LLM_API_URL);
    expect(r.model).toBe(GLOBAL.LLM_MODEL);
    expect(r.source).toBe('global');
    expect(r.enabled).toBe(true); // profile 本身有效，仅连接回落
  });

  it('LlmConfig 查询异常 → 静默回落全局，不炸', async () => {
    const { service } = createService({
      profile: { enabled: true, llmConfigId: 'cfg1' },
      llmConfigError: new Error('db down'),
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.apiUrl).toBe(GLOBAL.LLM_API_URL);
    expect(r.source).toBe('global');
  });

  it('profile 停用 → 整体回落全局（enabled:false，覆盖全部不生效）', async () => {
    const { service } = createService({
      profile: {
        enabled: false,
        llmConfigId: 'cfg1',
        llmModel: 'override-model',
        thinkingEnabled: true,
        llmTemperature: 1.5,
      },
      llmConfig: VALID_CFG,
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.enabled).toBe(false);
    expect(r.model).toBe(GLOBAL.LLM_MODEL);
    expect(r.thinkingParam).toBeNull();
    expect(r.temperature).toBeNull();
    expect(r.personaPrompt).toBeUndefined();
  });

  it('agentProfile 查询异常 → 静默回落全局，不炸', async () => {
    const { service } = createService({
      agentProfileError: new Error('db down'),
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.enabled).toBe(false);
    expect(r.apiUrl).toBe(GLOBAL.LLM_API_URL);
  });

  it('thinking 三态映射：true/false/null → enabled/disabled/null', async () => {
    const { service } = createService({
      profile: { enabled: true, thinkingEnabled: true },
      settings: GLOBAL,
    });
    expect((await service.resolve('kf_reception')).thinkingParam).toEqual({ type: 'enabled' });

    const { service: s2 } = createService({
      profile: { enabled: true, thinkingEnabled: false },
      settings: GLOBAL,
    });
    expect((await s2.resolve('kf_reception')).thinkingParam).toEqual({ type: 'disabled' });
  });

  it('llmTemperature 覆盖透传；未设为 null', async () => {
    const { service } = createService({
      profile: { enabled: true, llmTemperature: 0.9 },
      settings: GLOBAL,
    });
    expect((await service.resolve('kf_reception')).temperature).toBe(0.9);
  });

  it('personaPrompt/fallbackText trim 语义：空白 → undefined', async () => {
    const { service } = createService({
      profile: { enabled: true, personaPrompt: '  称呼宝子  ', fallbackText: '   ' },
      settings: GLOBAL,
    });
    const r = await service.resolve('welcome_msg');
    expect(r.personaPrompt).toBe('称呼宝子');
    expect(r.fallbackText).toBeUndefined();
  });

  it('tools/loopParams 透传：合法 Json → allow 数组与参数对象；未设 → null', async () => {
    const { service } = createService({
      profile: {
        enabled: true,
        tools: { allow: ['query_my_orders'] },
        loopParams: { maxTurns: 4, totalTimeoutMs: 45000 },
      },
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.toolAllowlist).toEqual(['query_my_orders']);
    expect(r.loopParams).toEqual({ maxTurns: 4, totalTimeoutMs: 45000 });

    const { service: s2 } = createService({
      profile: { enabled: true },
      settings: GLOBAL,
    });
    const r2 = await s2.resolve('kf_reception');
    expect(r2.toolAllowlist).toBeNull();
    expect(r2.loopParams).toBeNull();
  });

  it('tools/loopParams 非法 Json → 降级 null（不限/场景默认），不炸', async () => {
    const { service } = createService({
      profile: {
        enabled: true,
        tools: { allow: ['Bad-Name!', 'query_my_orders'] }, // 工具名不合法
        loopParams: { maxTurns: 999 }, // 超出域宽
      },
      settings: GLOBAL,
    });
    const r = await service.resolve('kf_reception');
    expect(r.toolAllowlist).toBeNull();
    expect(r.loopParams).toBeNull();
  });

  it('场景路由：welcome_msg / copilot_copy / contact_tags 各按 sceneKey 查询', async () => {
    for (const sceneKey of ['welcome_msg', 'copilot_copy', 'contact_tags'] as const) {
      const { service, prisma } = createService({ settings: GLOBAL });
      await service.resolve(sceneKey);
      expect(prisma.agentProfile.findUnique).toHaveBeenCalledWith({ where: { sceneKey } });
    }
  });
});

describe('AgentResolverService.resolveDefaultConnection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('对话默认接入指向有效行 → 行连接 + llmConfigId（成本归因到行）', async () => {
    const { service, prisma } = createService({
      llmConfig: VALID_CFG,
      settings: { LLM_DEFAULT_CONFIG_ID: 'cfg1' },
    });
    const conn = await service.resolveDefaultConnection();

    expect(prisma.llmConfig.findUnique).toHaveBeenCalledWith({ where: { id: 'cfg1' } });
    expect(conn).toEqual({
      apiUrl: VALID_CFG.apiUrl,
      apiKey: VALID_CFG.apiKey,
      model: VALID_CFG.model,
      llmConfigId: 'cfg1',
    });
  });

  it('默认接入停用 → 回退历史全局键（deprecated），llmConfigId 为 null', async () => {
    const { service } = createService({
      llmConfig: { ...VALID_CFG, enabled: false },
      settings: { LLM_DEFAULT_CONFIG_ID: 'cfg1', ...GLOBAL },
    });
    expect(await service.resolveDefaultConnection()).toEqual({
      apiUrl: GLOBAL.LLM_API_URL,
      apiKey: GLOBAL.LLM_API_KEY,
      model: GLOBAL.LLM_MODEL,
      llmConfigId: null,
    });
  });

  it('默认接入指向不存在的行 → 静默回退历史全局键，不炸', async () => {
    const { service } = createService({
      llmConfigError: new Error('db down'),
      settings: { LLM_DEFAULT_CONFIG_ID: 'gone', ...GLOBAL },
    });
    const conn = await service.resolveDefaultConnection();
    expect(conn?.apiUrl).toBe(GLOBAL.LLM_API_URL);
    expect(conn?.llmConfigId).toBeNull();
  });

  it('未选默认接入 → 历史全局键兜底（存量部署行为不变）', async () => {
    const { service } = createService({ settings: GLOBAL });
    const conn = await service.resolveDefaultConnection();
    expect(conn).toEqual({
      apiUrl: GLOBAL.LLM_API_URL,
      apiKey: GLOBAL.LLM_API_KEY,
      model: GLOBAL.LLM_MODEL,
      llmConfigId: null,
    });
  });

  it('全部未配置 → null（调用方自行降级）', async () => {
    const { service } = createService({ settings: {} });
    expect(await service.resolveDefaultConnection()).toBeNull();
  });

  it('resolve()：场景未关联接入时也预填默认接入（llmConfigId 归因到默认行）', async () => {
    const { service } = createService({
      llmConfig: VALID_CFG,
      settings: { LLM_DEFAULT_CONFIG_ID: 'cfg1' },
    });
    const r = await service.resolve('kf_reception');
    expect(r.enabled).toBe(false);
    expect(r.apiUrl).toBe(VALID_CFG.apiUrl);
    expect(r.llmConfigId).toBe('cfg1');
    expect(r.source).toBe('global');
  });
});
