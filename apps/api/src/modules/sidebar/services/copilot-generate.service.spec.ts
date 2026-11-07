import { describe, expect, it, vi } from 'vitest';
import {
  CopilotEvent,
  CopilotGenerateService,
  createAssistSplitter,
} from './copilot-generate.service';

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

// ─── 合并生成：分段器 ───────────────────────────────────────
describe('createAssistSplitter', () => {
  const collect = (chunks: string[]) => {
    const s = createAssistSplitter();
    const out: string[] = [];
    for (const c of chunks) for (const e of s.push(c)) out.push(`${e.part}:${e.delta}`);
    for (const e of s.flush()) out.push(`${e.part}:${e.delta}`);
    return out;
  };

  it('按行首标记切两路，标记本身不外泄', () => {
    expect(collect(['【判断】她在问安全。别谈单。【话术】姐，这款不含孕妇成分'])).toEqual([
      'brief:她在问安全。别谈单。',
      'talk:姐，这款不含孕妇成分',
    ]);
  });

  it('标记被拆在两个 delta 里仍正确分段（半截标记不涌进销售面板）', () => {
    expect(
      collect(['【判', '断】她在问安全', '。别谈单。', '【话', '术】姐，这款', '不含孕妇成分']),
    ).toEqual(['brief:她在问安全', 'brief:。别谈单。', 'talk:姐，这款', 'talk:不含孕妇成分']);
  });

  it('不按协议出标记 ⇒ 整段落 talk（等价旧单策略语义），brief 零字符供前端降级', () => {
    const s = createAssistSplitter();
    const parts: string[] = [];
    for (const e of s.push('姐，这款精华核心成分是 2% 神经酰胺')) parts.push(e.part);
    for (const e of s.flush()) parts.push(e.part);

    expect(parts.every((p) => p === 'talk')).toBe(true);
    expect(s.briefChars).toBe(0);
    expect(s.talkChars).toBeGreaterThan(0);
  });

  it('talk 之前出现的 brief 尾巴不含标记残字（扣住 ≤mark.length-1 字符）', () => {
    const s = createAssistSplitter();
    const out: string[] = [];
    for (const c of ['【判断】先给依据', '【', '话术】姐，好的']) {
      for (const e of s.push(c)) out.push(`${e.part}:${e.delta}`);
    }
    expect(out).toEqual(['brief:先给依据', 'talk:姐，好的']);
  });

  it('流中途只有半截标记就结束：按当前段刷出，不吞字', () => {
    expect(collect(['【判断】她卡在安全顾虑', '【话'])).toEqual([
      'brief:她卡在安全顾虑',
      'brief:【话',
    ]);
  });
});

// ─── 合并生成：一个按钮跑完读数 + 两半产出 ───────────────────
describe('CopilotGenerateService.streamAssist', () => {
  const assistLlm = (chunks: string[], spy?: any) =>
    ({
      classifyIntent: async () => ANALYSIS,
      streamAssist: async function* (...args: any[]) {
        spy?.(...args);
        for (const c of chunks) yield c;
      },
    }) as any;

  /** 合并流只需三参：signal 固定 undefined，opts 按用例传 */
  const run = async (service: CopilotGenerateService, opts?: { pastedConversation?: string }) => {
    const events: CopilotEvent[] = [];
    for await (const e of service.streamAssist('wm_x', member, 'A_RATIONAL', undefined, opts)) {
      events.push(e);
    }
    return events;
  };

  it('事件序：intent → stage×2 → brief → strategy → done，归因 id 与 intent 一致', async () => {
    const events = await run(
      makeService({
        llm: assistLlm(['【判断】她卡在安全顾虑。【话术】姐，成分表我发您']),
      }),
    );

    expect(events.map((e) => e.type)).toEqual([
      'intent',
      'stage',
      'stage',
      'brief',
      'strategy',
      'done',
    ]);
    const intent = events[0] as any;
    expect(intent.category).toBe('OBJECTION_PRICE');
    expect(intent.psychology).toEqual(ANALYSIS.psychology);
    expect(intent.generationId).toMatch(/^gen_[0-9a-f]{16}$/);
    expect((events[events.length - 1] as any).generationId).toBe(intent.generationId);
    expect((events[3] as any).delta).toBe('她卡在安全顾虑。');
    expect((events[4] as any).strategy).toBe('A_RATIONAL');
  });

  it('strategy 透传到 LLM 层（缺省 AUTO 可直传），读数行人话（不含枚举名）作第 3 参', async () => {
    const spy = vi.fn();
    const service = makeService({ llm: assistLlm(['【判断】x【话术】y'], spy) });
    for await (const _ of service.streamAssist('wm_x', member, 'AUTO', undefined)) {
      // 消费事件即可
    }

    const args = spy.mock.calls[0] as any[];
    expect(args[0]).toBe('AUTO');
    expect(args[2]).toContain('价格异议');
    expect(args[2]).toContain('0.8');
  });

  it('粘贴对话：只资产化一次，但仍作最高优先级上下文进生成（不重复落库也看得到）', async () => {
    const createSpy = vi.fn(async () => ({ id: 'p1' }));
    const spy = vi.fn();
    const service = makeService({
      prisma: {
        pastedConversation: { create: createSpy, update: async () => ({}) },
        contact: { findUnique: async () => ({ id: 'c1', tags: [] }), update: async () => ({}) },
      },
      llm: assistLlm(['【判断】x【话术】y'], spy),
    });

    await run(service, { pastedConversation: '客户：孕妇能用吗\n我：可以的' });

    expect(createSpy).toHaveBeenCalledTimes(1); // intent 路径落库，生成路径不重复
    const ctx = (spy.mock.calls[0] as any[])[1];
    expect(ctx.pastedConversation).toContain('孕妇能用吗');
  });

  it('话术半一字未出 ⇒ 显式 error，不留空白面板', async () => {
    const events = await run(makeService({ llm: assistLlm(['【判断】她只是随口问了一句']) }));

    expect(events.filter((e) => e.type === 'error')).toHaveLength(1);
    expect((events.find((e) => e.type === 'error') as any).strategy).toBe('A_RATIONAL');
    expect(events[events.length - 1].type).toBe('done');
    expect(events.some((e) => e.type === 'strategy')).toBe(false);
  });

  it('模型不按协议出标记 ⇒ 全文当话术，brief 零事件（前端用规则文案兜）', async () => {
    const events = await run(makeService({ llm: assistLlm(['姐，这款核心成分是 2% 神经酰胺']) }));

    expect(events.some((e) => e.type === 'brief')).toBe(false);
    expect(events.filter((e) => e.type === 'strategy')).toHaveLength(1);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('上游抛错：error 后仍 done，且已产出的 brief 不回滚', async () => {
    const events = await run(
      makeService({
        llm: {
          classifyIntent: async () => ANALYSIS,
          streamAssist: async function* () {
            yield '【判断】她卡在安全';
            throw new Error('上游超时');
          },
        } as any,
      }),
    );

    expect(events.map((e) => e.type)).toEqual([
      'intent',
      'stage',
      'stage',
      'brief',
      'error',
      'done',
    ]);
    expect((events[4] as any).message).toBe('上游超时');
  });
});
