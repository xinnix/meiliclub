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
      { getSection: () => '' } as any,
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

  it('客户画像注入：无 profileSummary 时骨架逐字节不变；有值时插画像段且协议段不被破坏', async () => {
    const { service } = createService();
    const baseline = await service.buildSystemPrompt(CTX);
    const withEmpty = await service.buildSystemPrompt({ ...CTX, profileSummary: '   ' });
    const withUndefined = await service.buildSystemPrompt({ ...CTX, profileSummary: undefined });
    // 空/缺省 → 输出与基线逐字节相等（向后兼容红线）
    expect(withEmpty).toBe(baseline);
    expect(withUndefined).toBe(baseline);

    const withProfile = await service.buildSystemPrompt({
      ...CTX,
      profileSummary: '她偏好云南豆手冲；近期关注粉水比例。',
    });
    expect(withProfile).toContain('## 客户画像（长期记忆');
    expect(withProfile).toContain('她偏好云南豆手冲；近期关注粉水比例。');
    // 画像段之外的骨架内容不变（协议段/状态机段保留）
    expect(withProfile).toContain('输出格式');
    expect(withProfile).toContain('销售流程状态机');
    expect(withProfile).toContain('- 测试产品');
  });
});

describe('SalesLlmService.buildChatMessages 历史时间前缀', () => {
  let service: SalesLlmService;
  beforeEach(() => {
    vi.stubGlobal(
      'Intl',
      new Proxy(Intl, {
        get(t, k) {
          return k === 'DateTimeFormat'
            ? class {
                constructor(_locale: string, _opts?: Record<string, string>) {}
                formatToParts(d: Date) {
                  // 固定「北京时间」视角的伪实现：UTC+8 偏移后按字段取值
                  const shifted = new Date(d.getTime() + 8 * 3600_000);
                  const pad = (n: number) => String(n).padStart(2, '0');
                  return [
                    { type: 'month', value: pad(shifted.getUTCMonth() + 1) },
                    { type: 'day', value: pad(shifted.getUTCDate()) },
                    { type: 'hour', value: pad(shifted.getUTCHours()) },
                    { type: 'minute', value: pad(shifted.getUTCMinutes()) },
                  ];
                }
              }
            : (t as any)[k];
        },
      }),
    );
    service = createService().service;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('带 sendTime 的历史消息加 [MM-DD HH:mm] 北京时间前缀', () => {
    const msgs = service.buildChatMessages(
      'sys',
      [
        { role: 'user', content: '山椒素适合什么情况', sendTime: new Date('2026-10-16T08:19:00Z') },
        { role: 'assistant', content: '适合晒后修护', sendTime: new Date('2026-10-16T08:20:00Z') },
        { role: 'user', content: '哈喽', sendTime: new Date('2026-10-16T08:49:00Z') },
      ],
      20,
    );
    expect(msgs[0]).toEqual({ role: 'system', content: 'sys' });
    expect(msgs[1].content).toBe('[10-16 16:19] 山椒素适合什么情况');
    expect(msgs[2].content).toBe('[10-16 16:20] 适合晒后修护');
    expect(msgs[3].content).toBe('[10-16 16:49] 哈喽');
  });

  it('无 sendTime 的历史消息保持原样（兼容旧调用方/测试桩）', () => {
    const msgs = service.buildChatMessages(
      'sys',
      [
        { role: 'user', content: '无时间消息' },
        { role: 'assistant', content: '回复' },
      ],
      20,
    );
    expect(msgs[1]).toEqual({ role: 'user', content: '无时间消息' });
    expect(msgs[2]).toEqual({ role: 'assistant', content: '回复' });
  });
});
