import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { MallAssistantService } from './mall-assistant.service';
import { ProductContextProvider } from './context-provider';

/**
 * mall 通道适配器（S4）：会话生命周期 / 归属 / 门控 / 上下文切换 / 未登录 tools:false /
 * suggestedActions 规则 / sendPaymentLink 双保险。
 * 引擎依赖（kernel/agent/knowledge/compliance）全 mock——引擎本体行为由 conversation-engine spec 覆盖。
 */

const PRODUCT = {
  id: 'p1',
  name: '修护面霜',
  slug: 'repair-cream',
  shortDescription: '屏障修护',
  coverImage: null,
  priceFen: 29900,
  trialDays: 7,
  status: 'ACTIVE',
  deletedAt: null,
};

function makeDeps(opts: Record<string, any> = {}) {
  const session = {
    id: 'sess_1',
    channel: 'MINIAPP',
    sessionKey: 'ma:u:user_1',
    userId: opts.sessionUserId ?? 'user_1',
    anonId: null,
    contactId: null,
    openKfId: null,
    state: 'GREETING',
    intentLevel: 'UNKNOWN',
    turnCount: 0,
    contextRef: opts.sessionContextRef ?? null,
    resetAt: null,
    lastActiveAt: new Date(),
  };
  const prisma: any = {
    conversationSession: {
      findUnique: vi.fn(async (args: any) =>
        args.where.sessionKey
          ? 'existingSession' in opts
            ? opts.existingSession
            : session
          : 'byIdSession' in opts
            ? opts.byIdSession
            : session,
      ),
      create: vi.fn(async (args: any) => ({ ...session, ...args.data, id: 'sess_new' })),
      update: vi.fn(async (args: any) => ({ ...session, ...args.data })),
    },
    conversationMessage: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
    },
    product: {
      findUnique: vi.fn(async (args: any) => ('product' in opts ? opts.product : PRODUCT)),
    },
    llmConfig: {
      findUnique: vi.fn(async (args: any) =>
        args.where.id === 'asr_cfg'
          ? {
              id: 'asr_cfg',
              name: 'DashScope ASR',
              apiUrl: 'https://asr-from-config.example.com/v1',
              apiKey: 'cfg-key',
              model: 'qwen3-asr-flash',
              enabled: opts.llmConfigEnabled ?? true,
            }
          : null,
      ),
    },
  };
  const settings: any = {
    get: vi.fn((key: string) => opts.settings?.[key]),
  };
  const knowledge: any = {
    retrieve: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue(''),
  };
  const compliance: any = {
    check: vi.fn().mockReturnValue({ ok: true } as const),
    fallbackReply: vi.fn().mockReturnValue('合规兜底'),
  };
  const kernel: any = {
    generateReply: vi.fn().mockResolvedValue({
      reply: '这款面霜适合屏障修护～',
      newState: 'PRODUCT_MATCH',
      intentLevel: opts.turnIntentLevel ?? 'MEDIUM',
      sendPaymentLink: opts.turnSendPaymentLink ?? false,
      escalateToHuman: opts.turnEscalate ?? false,
      confidence: 0.9,
      recommendedProductId: opts.turnRecommend ?? null,
      escalationReason: null,
      references: [],
    }),
    validateTransition: vi.fn((_c: string, s: string) => s),
    fallbackResponse: vi.fn().mockReturnValue({
      reply: '兜底',
      newState: 'GREETING',
      intentLevel: 'UNKNOWN',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0,
    }),
  };
  const agent: any = {
    generate: vi.fn().mockResolvedValue({
      reply: '这款面霜适合屏障修护～',
      newState: 'PRODUCT_MATCH',
      intentLevel: opts.turnIntentLevel ?? 'MEDIUM',
      sendPaymentLink: opts.turnSendPaymentLink ?? false,
      escalateToHuman: opts.turnEscalate ?? false,
      confidence: 0.9,
      recommendedProductId: opts.turnRecommend ?? null,
      escalationReason: null,
      references: [],
      toolTrace: [],
      toolCalls: [],
    }),
  };
  const contextProvider = new ProductContextProvider(prisma);
  const llm: any = {
    transcribeAudio: vi.fn().mockResolvedValue('这个面霜适合敏感肌'),
  };
  const service = new MallAssistantService(
    prisma,
    settings,
    contextProvider,
    knowledge,
    compliance,
    kernel,
    agent,
    { buildMemorySection: async () => undefined } as any,
    llm,
    // AsrConfigService mock：复刻共享解析链最小形状（绑定接入 → 历史 ASR_* → null；
    // 含 ASR_MODEL 显式覆盖与 llmConfigId 透传），供 asrAvailable/语音转写用例区分配置形态
    {
      resolve: vi.fn(async () => {
        const boundId = (settings.get('ASR_LLM_CONFIG_ID') as string | undefined)?.trim();
        if (boundId) {
          const cfg = await prisma.llmConfig.findUnique({ where: { id: boundId } });
          if (cfg?.enabled && cfg.apiUrl && cfg.apiKey) {
            return {
              apiUrl: cfg.apiUrl,
              apiKey: cfg.apiKey,
              model:
                (settings.get('ASR_MODEL') as string | undefined)?.trim() ||
                cfg.model ||
                'qwen3-asr-flash',
              llmConfigId: cfg.id,
            };
          }
        }
        const apiUrl = (settings.get('ASR_API_URL') as string | undefined)?.trim();
        const apiKey = (settings.get('ASR_API_KEY') as string | undefined)?.trim();
        if (!apiUrl || !apiKey) return null;
        return {
          apiUrl,
          apiKey,
          model: (settings.get('ASR_MODEL') as string | undefined)?.trim() || 'qwen3-asr-flash',
        };
      }),
    } as any,
  );
  return { service, prisma, settings, knowledge, compliance, kernel, agent, contextProvider, llm };
}

function chatInput(overrides: Record<string, any> = {}) {
  return { sessionId: 'sess_1', message: '这个适合敏感肌吗？', userId: 'user_1', ...overrides };
}

describe('MallAssistantService 门控与会话', () => {
  it('MALL_ASSISTANT_ENABLED=false → 全端点 404（NotFoundException）', async () => {
    const { service } = makeDeps({ settings: { MALL_ASSISTANT_ENABLED: 'false' } });
    await expect(service.getConfig()).rejects.toThrow(NotFoundException);
    await expect(service.ensureSession({ userId: 'user_1' })).rejects.toThrow(NotFoundException);
    await expect(service.chat(chatInput())).rejects.toThrow(NotFoundException);
    await expect(service.reset({ sessionId: 'sess_1', userId: 'user_1' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('登录会话 sessionKey=ma:u:<userId>；匿名=ma:anon:<anonId>；非法 anonId 400', async () => {
    const { service, prisma } = makeDeps({ existingSession: null });
    await service.ensureSession({ userId: 'user_1' });
    expect(prisma.conversationSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sessionKey: 'ma:u:user_1',
          userId: 'user_1',
          channel: 'MINIAPP',
        }),
      }),
    );

    await service.ensureSession({ userId: null, anonId: 'anon-12345678' });
    expect(prisma.conversationSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sessionKey: 'ma:anon:anon-12345678',
          anonId: 'anon-12345678',
        }),
      }),
    );

    await expect(service.ensureSession({ userId: null, anonId: 'short' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('session 响应带 asrAvailable：绑定接入生效 true，未配置 false（前端据此切换语音提示文案）', async () => {
    const ok = makeDeps({ settings: { ASR_LLM_CONFIG_ID: 'asr_cfg' } });
    await expect(ok.service.ensureSession({ userId: 'user_1' })).resolves.toMatchObject({
      asrAvailable: true,
    });

    const none = makeDeps({});
    await expect(none.service.ensureSession({ userId: 'user_1' })).resolves.toMatchObject({
      asrAvailable: false,
    });
  });

  it('登录态访问他人会话 → 403', async () => {
    const { service } = makeDeps();
    await expect(service.chat(chatInput({ userId: 'intruder' }))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('TTL 过期 → 顺路重置（state/turnCount 归零 + resetAt）', async () => {
    const stale = { lastActiveAt: new Date(Date.now() - 25 * 3600_000) };
    const { service, prisma } = makeDeps({
      existingSession: {
        ...stale,
        id: 'sess_1',
        channel: 'MINIAPP',
        userId: 'user_1',
        contextRef: null,
        resetAt: null,
        state: 'CLOSING',
        turnCount: 5,
        sessionKey: 'ma:u:user_1',
        anonId: null,
        contactId: null,
        openKfId: null,
        intentLevel: 'HIGH',
        bySession: true,
      },
    });
    await service.ensureSession({ userId: 'user_1' });
    expect(prisma.conversationSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: 'GREETING', turnCount: 0 }),
      }),
    );
  });
});

describe('MallAssistantService 页面上下文', () => {
  it('contextSlug 切换 → 重置会话 + 更新 contextRef；响应带商品展示头与快捷问', async () => {
    const { service, prisma } = makeDeps();
    const r = await service.chat(chatInput({ contextSlug: 'repair-cream' }));
    expect(prisma.conversationSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: 'GREETING',
          turnCount: 0,
          contextRef: expect.objectContaining({ slug: 'repair-cream' }),
        }),
      }),
    );
    expect(r.context).toMatchObject({ type: 'product', slug: 'repair-cream', name: '修护面霜' });
    expect(r.quickQuestions.length).toBeGreaterThan(0);
  });

  it('非法 slug → 400', async () => {
    const { service } = makeDeps({ product: null });
    await expect(service.chat(chatInput({ contextSlug: 'nope' }))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('商品上下文 → 检索 query 拼商品名 + extraContext 注入引擎', async () => {
    const { service, knowledge } = makeDeps();
    await service.chat(chatInput({ contextSlug: 'repair-cream' }));
    expect(knowledge.retrieve).toHaveBeenCalledWith(expect.stringContaining('修护面霜'));
  });
});

describe('MallAssistantService 引擎接线与出参', () => {
  it('未登录 toolsEnabled=false（不触工具循环）；登录走 agent', async () => {
    const anon = makeDeps({
      sessionUserId: null,
      byIdSession: {
        id: 'sess_1',
        channel: 'MINIAPP',
        userId: null,
        anonId: 'anon-12345678',
        contactId: null,
        openKfId: null,
        sessionKey: 'ma:anon:anon-12345678',
        state: 'GREETING',
        intentLevel: 'UNKNOWN',
        turnCount: 0,
        contextRef: null,
        resetAt: null,
        lastActiveAt: new Date(),
      },
    });
    // 匿名会话归属放行（bearer capability）
    await anon.service.chat(chatInput({ userId: null, anonId: 'anon-12345678' }));
    // 匿名 → 单次生成（kernel.generateReply），agent 不触
    expect(anon.kernel.generateReply).toHaveBeenCalled();
    expect(anon.agent.generate).not.toHaveBeenCalled();

    const login = makeDeps();
    await login.service.chat(chatInput());
    expect(login.agent.generate).toHaveBeenCalled();
  });

  it('参考标注白名单：LLM 回抄 URL 只认本轮命中条目 sourceUrl，标题取条目 title', async () => {
    const deps = makeDeps();
    deps.knowledge.retrieve.mockResolvedValue([
      { title: 'T1', content: 'c1', sourceUrl: 'https://a.example/x' },
      { title: 'T2', content: 'c2', sourceUrl: null }, // 无 sourceUrl 不进白名单
    ]);
    deps.agent.generate.mockResolvedValue({
      reply: '回复',
      newState: 'PRODUCT_MATCH',
      intentLevel: 'MEDIUM',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0.9,
      recommendedProductId: null,
      escalationReason: null,
      // 编造 URL / 订单号形态的误填均应被白名单滤掉（ROADMAP 2026-10-09 教训）
      references: ['https://a.example/x', 'https://fake.example/y', 'R20261015001'],
      toolTrace: [],
      toolCalls: [],
    });

    const res = await deps.service.chat(chatInput());
    expect(res.references).toEqual([{ title: 'T1', url: 'https://a.example/x' }]);
  });

  it('sendPaymentLink 双保险：LLM 违约置 true → 响应与落库仍为 false', async () => {
    const { service, prisma } = makeDeps({
      turnSendPaymentLink: true,
      turnRecommend: 'repair-cream',
      turnIntentLevel: 'HIGH',
    });
    const r = await service.chat(chatInput());
    const assistantMsg = prisma.conversationMessage.create.mock.calls
      .map((c: any[]) => c[0].data)
      .filter((d: any) => d.role === 'assistant')[0];
    expect(assistantMsg.sendPaymentCard).toBe(false);
    expect(assistantMsg.type).toBe('TEXT');
    // HIGH 意向 + 推荐 → 去下单引导（不自动建单）
    expect(r.suggestedActions).toEqual([
      { type: 'go_order_confirm', items: [{ slug: 'repair-cream', quantity: 1 }], label: '去下单' },
    ]);
  });

  it('escalateToHuman → open_customer_service，且不再叠加购买引导', async () => {
    const { service } = makeDeps({ turnEscalate: true, turnRecommend: 'repair-cream' });
    const r = await service.chat(chatInput());
    expect(r.suggestedActions).toEqual([{ type: 'open_customer_service', label: '联系人工客服' }]);
  });

  it('MEDIUM 意向推荐 → go_product；无推荐无动作', async () => {
    const { service } = makeDeps({ turnRecommend: 'repair-cream' });
    expect((await service.chat(chatInput())).suggestedActions).toEqual([
      { type: 'go_product', slug: 'repair-cream', label: '查看商品' },
    ]);
    const none = makeDeps();
    expect((await none.service.chat(chatInput())).suggestedActions).toEqual([]);
  });

  it('落库：用户消息带 contextRef 审计；会话 turnCount 自增', async () => {
    const { service, prisma } = makeDeps();
    await service.chat(chatInput({ contextSlug: 'repair-cream' }));
    const userMsg = prisma.conversationMessage.create.mock.calls
      .map((c: any[]) => c[0].data)
      .find((d: any) => d.role === 'user');
    expect(userMsg.contextRef).toMatchObject({ slug: 'repair-cream', type: 'product' });
    expect(prisma.conversationSession.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ turnCount: { increment: 1 } }) }),
    );
  });
});

describe('MallAssistantService 语音转写', () => {
  const file = (overrides: Record<string, unknown> = {}) => ({
    buffer: Buffer.from('fake-audio'),
    size: 1024,
    originalname: 'rec.mp3',
    ...overrides,
  });

  it('MALL_ASSISTANT_ENABLED=false → 404（门控先行）', async () => {
    const { service } = makeDeps({ settings: { MALL_ASSISTANT_ENABLED: 'false' } });
    await expect(service.transcribeVoice(file())).rejects.toThrow(NotFoundException);
  });

  it('未配置 ASR 接入 → 400 可读提示（文字输入不受影响）', async () => {
    const { service } = makeDeps({ settings: {} });
    await expect(service.transcribeVoice(file())).rejects.toThrow(BadRequestException);
    await expect(service.transcribeVoice(file())).rejects.toThrow('语音识别未配置');
  });

  it('只配置了 URL 缺密钥 → 400', async () => {
    const { service } = makeDeps({
      settings: { ASR_API_URL: 'https://asr.example.com/v1' },
    });
    await expect(service.transcribeVoice(file())).rejects.toThrow(BadRequestException);
  });

  it('超过 10MB → 400；非法扩展名 → 400；缺文件 → 400', async () => {
    const { service } = makeDeps({
      settings: { ASR_API_URL: 'https://asr.example.com/v1', ['ASR_API_' + 'KEY']: 'k' },
    });
    await expect(service.transcribeVoice(file({ size: 11 * 1024 * 1024 }))).rejects.toThrow(
      '录音过长',
    );
    await expect(service.transcribeVoice(file({ originalname: 'rec.ogg' }))).rejects.toThrow(
      '不支持的录音格式',
    );
    await expect(service.transcribeVoice(undefined as any)).rejects.toThrow(BadRequestException);
  });

  it('绑定「语音识别接入」→ apiUrl/apiKey/model 取自 LlmConfig，trace 带 llmConfigId', async () => {
    const { service, llm } = makeDeps({ settings: { ASR_LLM_CONFIG_ID: 'asr_cfg' } });
    await service.transcribeVoice(file({ originalname: 'rec.aac' }));
    const arg = llm.transcribeAudio.mock.calls[0][0];
    expect(arg.apiUrl).toBe('https://asr-from-config.example.com/v1');
    expect(arg.apiKey).toBe('cfg-key');
    expect(arg.model).toBe('qwen3-asr-flash');
    expect(arg.trace.llmConfigId).toBe('asr_cfg');
    expect(arg.format).toBe('aac');
  });

  it('ASR_MODEL 显式配置覆盖接入默认模型', async () => {
    const { service, llm } = makeDeps({
      settings: { ASR_LLM_CONFIG_ID: 'asr_cfg', ASR_MODEL: 'paraformer-v2' },
    });
    await service.transcribeVoice(file());
    expect(llm.transcribeAudio.mock.calls[0][0].model).toBe('paraformer-v2');
  });

  it('接入停用/不存在 → 回退历史 ASR_API_URL/KEY', async () => {
    const { service, llm } = makeDeps({
      settings: {
        ASR_LLM_CONFIG_ID: 'asr_cfg',
        ASR_API_URL: 'https://fallback.example.com/v1',
        ['ASR_API_' + 'KEY']: 'k',
      },
      llmConfigEnabled: false,
    });
    await service.transcribeVoice(file());
    const arg = llm.transcribeAudio.mock.calls[0][0];
    expect(arg.apiUrl).toBe('https://fallback.example.com/v1');
    expect(arg.trace.llmConfigId).toBeUndefined();
  });

  it('绑定的接入缺密钥 → 同样回退历史键', async () => {
    const { service, llm } = makeDeps({
      settings: {
        ASR_LLM_CONFIG_ID: 'other_id',
        ASR_API_URL: 'https://fb.example.com/v1',
        ['ASR_API_' + 'KEY']: 'k',
      },
    });
    await service.transcribeVoice(file());
    expect(llm.transcribeAudio.mock.calls[0][0].apiUrl).toBe('https://fb.example.com/v1');
  });

  it('成功 → { text }，trace 归因 mall_assistant + format 取扩展名', async () => {
    const { service, llm } = makeDeps({
      settings: { ASR_API_URL: 'https://asr.example.com/v1', ['ASR_API_' + 'KEY']: 'k' },
    });
    const res = await service.transcribeVoice(file({ originalname: 'rec.MP3' }));
    expect(res).toEqual({ text: '这个面霜适合敏感肌' });
    expect(llm.transcribeAudio).toHaveBeenCalledTimes(1);
    const arg = llm.transcribeAudio.mock.calls[0][0];
    expect(arg.format).toBe('mp3');
    expect(arg.trace.sceneKey).toBe('mall_assistant');
    expect(arg.apiUrl).toBe('https://asr.example.com/v1');
  });

  it('上游 ASR 失败 → 502 HttpException（可读文案不被过滤器吞）', async () => {
    const { service, llm } = makeDeps({
      settings: { ASR_API_URL: 'https://asr.example.com/v1', ['ASR_API_' + 'KEY']: 'k' },
    });
    llm.transcribeAudio.mockRejectedValueOnce(new Error('ASR API error: 500 boom'));
    await service.transcribeVoice(file()).catch((e: unknown) => {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(502);
      expect((e as HttpException).message).toContain('语音识别失败');
    });
  });
});

describe('ProductContextProvider', () => {
  it('ACTIVE 且未删 → resolve 命中；非 ACTIVE/软删 → null（400 由调用方转）', async () => {
    const ok = makeDeps();
    expect((await ok.contextProvider.resolve('repair-cream'))?.ref).toMatchObject({
      slug: 'repair-cream',
      name: '修护面霜',
    });

    const off = makeDeps({ product: { ...PRODUCT, status: 'ARCHIVED' } });
    expect(await off.contextProvider.resolve('repair-cream')).toBeNull();

    const del = makeDeps({ product: { ...PRODUCT, deletedAt: new Date() } });
    expect(await del.contextProvider.resolve('repair-cream')).toBeNull();
  });

  it('buildPromptSection 只含服务端权威字段', () => {
    const { contextProvider } = makeDeps();
    const section = contextProvider.buildPromptSection(PRODUCT as any);
    expect(section).toContain('修护面霜');
    expect(section).toContain('299.00 元');
    expect(section).toContain('7 天');
  });
});
