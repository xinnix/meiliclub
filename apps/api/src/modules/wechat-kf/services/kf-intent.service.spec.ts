import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { KfIntentService } from './kf-intent.service';

/**
 * KfIntentService 分类装配（wiring）与降级语义：
 * - SALES 按 slug 命中在售目录（幻觉 slug / 非 SALES 带值 → 不命中）
 * - 任何失败（未配置/超时/非 JSON）→ 降级 { CONSULT, confidence: 0 }，不 throw
 * LLM 请求经共享 LlmClientService.chatJson 发出（stub global.fetch 在 wire 层断言）。
 */

const PRODUCTS = [
  {
    id: 'p1',
    name: '氨基酸洁面',
    slug: 'amino-gentle-cleanser',
    shortDescription: '温和洁面',
    priceFen: 9900,
    features: [],
  },
  {
    id: 'p2',
    name: '修护面霜',
    slug: 'repair-cream',
    shortDescription: '屏障修护',
    priceFen: 29900,
    features: [],
  },
];

const HISTORY = [
  { role: 'assistant' as const, content: '你好，欢迎～' },
  { role: 'user' as const, content: '这个多少钱，怎么买？' },
];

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
    findActive: vi.fn().mockResolvedValue(overrides.products ?? PRODUCTS),
    formatForPrompt: vi.fn(
      (ps: any[]) => ps.map((p) => `- ${p.slug}: "${p.name}"`).join('\n') || '（暂无可用产品）',
    ),
  };
  const agentResolver = new AgentResolverService(prisma as any, settings as any);
  return {
    service: new KfIntentService(
      productService as any,
      agentResolver,
      new LlmClientService(settings as any),
    ),
    productService,
  };
}

/** stub global.fetch 返回指定 LLM 文本 */
function stubFetchReply(content: string | (() => string)) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { role: 'assistant', content } }] }),
    })),
  );
}

describe('KfIntentService.classify', () => {
  beforeEach(() => {
    stubFetchReply(
      JSON.stringify({ intent: 'SALES', confidence: 0.9, recommendedProductId: 'repair-cream' }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function globalSettings() {
    return { LLM_API_URL: 'https://global.example.com', LLM_API_KEY: 'sk-global' };
  }

  it('SALES + slug 命中目录 → 携带产品对象', async () => {
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res.intent).toBe('SALES');
    expect(res.product).toEqual({ id: 'p2', name: '修护面霜', slug: 'repair-cream' });
  });

  it('SALES + 幻觉 slug → product undefined', async () => {
    stubFetchReply(
      JSON.stringify({ intent: 'SALES', confidence: 0.9, recommendedProductId: 'nope' }),
    );
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res.intent).toBe('SALES');
    expect(res.product).toBeUndefined();
  });

  it('非 SALES 带 recommendedProductId → product undefined', async () => {
    stubFetchReply(
      JSON.stringify({ intent: 'CONSULT', confidence: 0.8, recommendedProductId: 'repair-cream' }),
    );
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res.intent).toBe('CONSULT');
    expect(res.product).toBeUndefined();
  });

  it('非法 intent 值 → zod catch 收敛 CONSULT', async () => {
    stubFetchReply(JSON.stringify({ intent: 'BUY_NOW', confidence: 0.9 }));
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res.intent).toBe('CONSULT');
  });

  it('返回非 JSON → 降级 CONSULT（confidence 0）', async () => {
    stubFetchReply('我不是 JSON');
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res).toEqual({ intent: 'CONSULT', confidence: 0 });
  });

  it('fetch reject（超时/网络）→ 降级 CONSULT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('timeout');
      }),
    );
    const { service } = createService({ settings: globalSettings() });
    const res = await service.classify(HISTORY);
    expect(res).toEqual({ intent: 'CONSULT', confidence: 0 });
  });

  it('LLM 连接缺失（无全局无场景）→ 降级 CONSULT（不炸接待）', async () => {
    const { service } = createService({});
    const res = await service.classify(HISTORY);
    expect(res).toEqual({ intent: 'CONSULT', confidence: 0 });
  });

  it('参数装配：默认温度 0.1 / maxTokens 200 / thinking 默认关 / 历史窗口 slice(-6)', async () => {
    const { service } = createService({ settings: globalSettings() });
    const long = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 ? ('assistant' as const) : ('user' as const),
      content: `m${i}`,
    }));
    await service.classify(long);

    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.temperature).toBe(0.1);
    expect(body.max_tokens).toBe(200);
    // 小 JSON 任务 thinking 会挤占 token 预算（空 content），profile 未显式开启时默认关
    expect(body.thinking).toEqual({ type: 'disabled' });
    // system + 最近 6 条
    expect(body.messages).toHaveLength(7);
    expect(body.messages[body.messages.length - 1].content).toBe('m19');
  });

  it('profile.thinkingEnabled=true 显式开启 → 透传 enabled（覆盖默认关）', async () => {
    const { service } = createService({
      settings: globalSettings(),
      profile: { enabled: true, thinkingEnabled: true },
    });
    await service.classify(HISTORY);
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.thinking).toEqual({ type: 'enabled' });
  });

  it('profile.llmTemperature 覆盖默认 0.1；personaPrompt 注入骨架尾', async () => {
    const { service } = createService({
      settings: globalSettings(),
      profile: { enabled: true, llmTemperature: 0.3, personaPrompt: '我们是敏感肌护肤品品牌' },
    });
    await service.classify(HISTORY);

    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body);
    expect(body.temperature).toBe(0.3);
    expect(body.messages[0].content).toContain('我们是敏感肌护肤品品牌');
    // 协议段（输出 JSON 契约）在业务补充说明之前，不被改坏
    const sys = body.messages[0].content;
    expect(sys.indexOf('## 输出格式')).toBeLessThan(sys.indexOf('## 业务补充说明'));
  });
});

describe('buildSystemPrompt 协议契约', () => {
  function create() {
    return createService({ settings: { LLM_API_URL: 'u', LLM_API_KEY: 'k' } }).service;
  }

  it('输出示例不再偏置 OFF_TOPIC，判定原则含不对称提示', () => {
    const sys = create().buildSystemPrompt(undefined, PRODUCTS);
    // 旧版示例偏置：单示例值恰为 OFF_TOPIC + 枚举列表 OFF_TOPIC 列首，低温下模型照抄
    expect(sys).not.toContain('{ "intent": "OFF_TOPIC"');
    expect(sys.indexOf('CONSULT, SALES, AFTERSALE')).toBeLessThan(
      sys.indexOf('OFF_TOPIC, UNKNOWN'),
    );
    expect(sys).toContain('宁可误判为 CONSULT');
    // 打招呼/服务请求归 CONSULT（线上误判「你好」「查询我的订单」的修复锚点）
    expect(sys).toContain('打招呼');
    expect(sys).toContain('查询本人的订单');
  });

  it('UNKNOWN 收敛提示在位（防误判漂移到转人工分支）', () => {
    const sys = create().buildSystemPrompt(undefined, PRODUCTS);
    expect(sys).toContain('判断模糊时选 CONSULT，不要选 UNKNOWN');
  });

  it('SALES 选品从严契约在位（指名才填 slug；发卡降激进口径锚点）', () => {
    const sys = create().buildSystemPrompt(undefined, PRODUCTS);
    // 指名才填：品类词/求推荐/多款 → null
    expect(sys).toContain('明确指名了一款具体商品');
    expect(sys).toContain('宁可 null 不可乱填');
    // 示例行：询价/求推荐不再给「目录中最匹配的 slug」旧口径
    expect(sys).not.toContain('目录中最匹配的 slug');
    expect(sys).toContain('先文字回应');
    // 字段说明同步收紧
    expect(sys).toContain('禁止替客户选品');
  });

  it('personaPrompt append 契约不破：输出格式在业务补充说明之前', () => {
    const sys = create().buildSystemPrompt('我们是敏感肌护肤品品牌', PRODUCTS);
    expect(sys).toContain('我们是敏感肌护肤品品牌');
    expect(sys.indexOf('## 输出格式')).toBeLessThan(sys.indexOf('## 业务补充说明'));
  });
});
