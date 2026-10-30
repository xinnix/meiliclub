import { describe, expect, it, vi } from 'vitest';
import { CopilotEvent, CopilotGenerateService } from './copilot-generate.service';

const ANALYSIS = {
  category: 'OBJECTION_PRICE',
  psychology: { anxiety: 0.6, priceSensitivity: 0.8, trust: 0.4 },
};

const llm = {
  classifyIntent: async () => ANALYSIS,
  // 两个 delta 的流式策略
  streamStrategy: async function* () {
    yield '话术一';
    yield '话术二';
  },
} as any;

const profile = {
  getProfile: async () => ({
    contact: { id: 'c1', nickname: '王女士', intentLevel: 'HIGH' },
    tags: [{ name: '复购常客', source: 'BEHAVIOR', at: '2026-09-14' }],
    stats: { paidOrders: 2, totalPaidAmountFen: 13600 },
    recentMessages: [{ role: 'user', content: '怎么买' }],
  }),
} as any;

const GEN = `gen_${'a'.repeat(16)}`;

function makeService(
  overrides: {
    llm?: any;
    prisma?: any;
    redis?: any;
    knowledge?: any;
    customerProfileService?: any;
  } = {},
) {
  const prisma = overrides.prisma ?? {
    pastedConversation: { create: async () => ({ id: 'p1' }), update: async () => ({}) },
    contact: {
      findUnique: async () => ({ id: 'c1', tags: [] }),
      update: async () => ({}),
    },
  };
  const redis = overrides.redis ?? { get: async () => null, set: async () => {} };
  const knowledge = overrides.knowledge ?? {
    retrieve: async () => [],
    formatForPrompt: () => '',
  };
  const cps = overrides.customerProfileService ?? { scheduleUpdate: async () => ({}) };
  return new CopilotGenerateService(
    overrides.llm ?? llm,
    profile,
    prisma,
    knowledge,
    cps,
    { listInjectable: async () => [], formatForPrompt: () => '' } as any, // contactMemory
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    redis,
  );
}

const member = { userId: 'u', corpId: 'c' };

describe('CopilotGenerateService.analyzeIntent', () => {
  it('铸造 generationId 并写 Redis 节流缓存', async () => {
    const setSpy = vi.fn();
    const service = makeService({ redis: { get: async () => null, set: setSpy } });
    const r = await service.analyzeIntent('wm_x', member);

    expect(r.cached).toBe(false);
    expect(r.generationId).toMatch(/^gen_[0-9a-f]{16}$/);
    expect(r.analysis).toEqual(ANALYSIS);
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(String(setSpy.mock.calls[0][0])).toContain('sidebar:intent:c:u:wm_x');
  });

  it('节流命中：直接返回缓存并标记 cached=true，不再调 LLM', async () => {
    const classifySpy = vi.fn();
    const cached = {
      analysis: {
        category: 'GENERAL',
        psychology: { anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 },
      },
      generationId: GEN,
    };
    const service = makeService({
      redis: { get: async () => cached, set: async () => {} },
      llm: { classifyIntent: classifySpy, streamStrategy: async function* () {} },
    });
    const r = await service.analyzeIntent('wm_x', member);

    expect(r.cached).toBe(true);
    expect(r.generationId).toBe(GEN);
    expect(classifySpy).not.toHaveBeenCalled();
  });

  it('带 pastedConversation 强制重跑：跳过读缓存 + 资产化落库 + 意图回填 + 画像刷新', async () => {
    const getSpy = vi.fn();
    const createSpy = vi.fn(async () => ({ id: 'p1' }));
    const updateSpy = vi.fn(async () => ({}));
    const scheduleSpy = vi.fn(async () => ({}));
    const service = makeService({
      redis: { get: getSpy, set: async () => {} },
      prisma: {
        pastedConversation: { create: createSpy, update: updateSpy },
        contact: {
          findUnique: async () => ({ id: 'c1', tags: [] }),
          update: async () => ({}),
        },
      },
      customerProfileService: { scheduleUpdate: scheduleSpy },
    });
    const r = await service.analyzeIntent('wm_x', member, { pastedConversation: '太贵了' });

    expect(r.cached).toBe(false);
    expect(getSpy).not.toHaveBeenCalled(); // 有粘贴 ⇒ 强制，跳过读缓存
    expect(createSpy).toHaveBeenCalledTimes(1); // 粘贴对话落库
    expect(updateSpy).toHaveBeenCalled(); // intentCategory 回填
    expect(scheduleSpy).toHaveBeenCalled(); // 画像异步刷新
  });
});

describe('CopilotGenerateService.streamStrategyOnce', () => {
  it('事件序：strategy delta×2 → done，generationId 回传一致', async () => {
    const service = makeService();
    const events: CopilotEvent[] = [];
    for await (const e of service.streamStrategyOnce('wm_x', member, 'B_EMOTIONAL', GEN)) {
      events.push(e);
    }

    expect(events.map((e) => e.type)).toEqual(['stage', 'stage', 'strategy', 'strategy', 'done']);
    expect(
      events.every(
        (e) => e.type === 'stage' || (e as any).strategy === 'B_EMOTIONAL' || e.type === 'done',
      ),
    ).toBe(true);
    expect((events[events.length - 1] as any).generationId).toBe(GEN);
  });

  it('策略失败：写 error 事件后仍 done', async () => {
    const service = makeService({
      llm: {
        streamStrategy: async function* () {
          throw new Error('上游超时');
        },
      },
    });
    const events: CopilotEvent[] = [];
    for await (const e of service.streamStrategyOnce('wm_x', member, 'A_RATIONAL', GEN)) {
      events.push(e);
    }

    expect(events.map((e) => e.type)).toEqual(['stage', 'stage', 'error', 'done']);
    const err = events.find((e) => e.type === 'error')!;
    expect((err as any).strategy).toBe('A_RATIONAL');
    expect((err as any).message).toBe('上游超时');
    expect(events[events.length - 1].type).toBe('done');
  });

  it('done.references：只取有 sourceUrl 的命中条目，上限 2 条', async () => {
    const service = makeService({
      knowledge: {
        retrieve: async () => [
          { title: 'T1', sourceUrl: 'https://a.example/x' },
          { title: 'T2', sourceUrl: null }, // 无 sourceUrl 不进参考
          { title: 'T3', sourceUrl: 'https://b.example/y' },
          { title: 'T4', sourceUrl: 'https://c.example/z' }, // 超上限被截断
        ],
        formatForPrompt: () => '知识段',
      },
    });
    const events: CopilotEvent[] = [];
    for await (const e of service.streamStrategyOnce('wm_x', member, 'C_UPSELL', GEN)) {
      events.push(e);
    }

    const last = events[events.length - 1];
    expect(last.type).toBe('done');
    expect((last as any).references).toEqual([
      { title: 'T1', url: 'https://a.example/x' },
      { title: 'T3', url: 'https://b.example/y' },
    ]);
  });

  it('tone 透传：滑杆值原样传给 LLM 层注入风格倾向', async () => {
    const streamSpy = vi.fn(function* (
      _strategy: string,
      _ctx: unknown,
      _signal: unknown,
      _knowledge: unknown,
      _trace: unknown,
      _tone?: number,
    ) {
      yield 'x';
    });
    const service = makeService({
      llm: { streamStrategy: streamSpy },
    });
    for await (const _ of service.streamStrategyOnce(
      'wm_x',
      member,
      'A_RATIONAL',
      GEN,
      undefined,
      30,
    )) {
      // 消费事件即可
    }

    expect(streamSpy).toHaveBeenCalledTimes(1);
    const args = streamSpy.mock.calls[0] as unknown[];
    expect(args[0]).toBe('A_RATIONAL');
    expect(args[5]).toBe(30); // 第 6 参 = tone
  });
});
