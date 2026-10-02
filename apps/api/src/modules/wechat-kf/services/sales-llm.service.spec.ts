import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { SalesLlmService } from './sales-llm.service';

const CTX = {
  sessionState: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  messages: [],
};

function createService(overrides: Record<string, any> = {}) {
  const prisma = {
    agentProfile: {
      findUnique: vi.fn().mockResolvedValue(overrides.profile ?? null),
    },
  };
  const settings = { get: vi.fn(() => overrides.override ?? undefined) };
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
      new LlmClientService(settings as any),
    ),
    prisma,
    settings,
  };
}

describe('SalesLlmService.buildSystemPrompt 三层优先级', () => {
  beforeEach(() => {
    vi.spyOn(SalesLlmService.prototype as any, 'buildDefaultSkeleton');
  });
  afterEach(() => vi.restoreAllMocks());

  it('Layer 1：persona 有值 → 骨架 + 人设叠加段（JSON 协议段保留）', async () => {
    const { service, prisma } = createService({
      profile: { enabled: true, personaPrompt: '称呼客户为「宝子」' },
    });
    const prompt = await service.buildSystemPrompt(CTX);
    expect(prompt).toContain('称呼客户为「宝子」');
    expect(prompt).toContain('## 人设与语气（运营配置，优先遵守）');
    // 骨架的输出格式协议段仍在（不被 persona 改坏）
    expect(prompt).toContain('输出格式');
    expect(prompt).toContain('"reply"');
    expect(prompt).toContain('销售流程状态机');
    expect(prisma.agentProfile.findUnique).toHaveBeenCalledWith({
      where: { sceneKey: 'kf_reception' },
    });
  });

  it('Layer 1 不生效：enabled=false → 落到 override', async () => {
    const { service } = createService({
      profile: { enabled: false, personaPrompt: '不该出现' },
      override: '整段覆盖提示词',
    });
    const prompt = await service.buildSystemPrompt(CTX);
    expect(prompt).toBe('整段覆盖提示词');
    expect(prompt).not.toContain('不该出现');
  });

  it('Layer 1 不生效：persona 为空 → 落到 override（向后兼容现状）', async () => {
    const { service } = createService({
      profile: { enabled: true, personaPrompt: '   ' },
      override: '整段覆盖提示词',
    });
    expect(await service.buildSystemPrompt(CTX)).toBe('整段覆盖提示词');
  });

  it('Layer 3：profile 与 override 均无 → 默认骨架', async () => {
    const { service } = createService();
    const prompt = await service.buildSystemPrompt(CTX);
    expect(prompt).toContain('销售流程状态机');
    expect(prompt).toContain('输出格式');
  });

  it('DB 异常 → 降级不炸接待（走 override / 骨架）', async () => {
    const { service, prisma } = createService({ override: undefined });
    prisma.agentProfile.findUnique = vi.fn().mockRejectedValue(new Error('db down'));
    const prompt = await service.buildSystemPrompt(CTX);
    expect(prompt).toContain('输出格式');
  });
});
