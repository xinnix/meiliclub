import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { WELCOME_TIMING, WelcomeMessageService } from './welcome-message.service';

function buildDeps(overrides: Record<string, any> = {}) {
  const contactMeta: Record<string, any> = overrides.contactMeta ?? { liveCodeId: 'lc1' };
  const prisma = {
    agentProfile: {
      findUnique: vi.fn().mockResolvedValue(
        overrides.profile ?? {
          enabled: true,
          personaPrompt: null,
          fallbackText: '你好 {{nickname}}，买了 {{skuNames}}，来自 {{channel}}',
          llmModel: null,
          llmTemperature: null,
        },
      ),
    },
    llmConfig: {
      findUnique: vi.fn().mockResolvedValue(overrides.llmConfig ?? null),
    },
    contact: {
      findUnique: vi.fn().mockResolvedValue(
        overrides.contact ?? {
          id: 'c1',
          openId: 'wmX',
          nickname: '莉莉',
          utmSource: 'lc_abc',
          metadata: contactMeta,
        },
      ),
      update: vi.fn().mockResolvedValue({}),
    },
    order: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          overrides.orders ?? [
            { product: { name: '修护精华' } },
            { product: null },
            { product: { name: '安瓶面霜' } },
          ],
        ),
    },
    liveCode: {
      findUnique: vi.fn().mockResolvedValue({ name: '618 包裹卡' }),
    },
  };
  // 平台参数：WX_WORK_SIDEBAR_SECRET 恒有；全局 LLM 默认已配置（llmConfigured:false = 全局未配置）
  const settings = {
    get: vi.fn((key: string) => {
      if (key === 'WX_WORK_SIDEBAR_SECRET') return overrides.secret ?? 'secret-x';
      if (overrides.llmConfigured === false) return overrides.settings?.[key];
      return (
        overrides.settings?.[key] ??
        ({ LLM_API_URL: 'https://global.x.com', LLM_API_KEY: 'sk-global' } as any)[key]
      );
    }),
  };
  // 模拟全局环境：llmConfigured:false = 全局未配置；isConfigured 优先看场景连接覆盖
  const llmClient = {
    isConfigured: vi.fn((conn?: { apiUrl?: string; apiKey?: string }) => {
      const globalUrl = overrides.llmConfigured === false ? undefined : 'https://global.x.com';
      const globalKey = overrides.llmConfigured === false ? undefined : 'sk-global';
      return Boolean((conn?.apiUrl ?? globalUrl) && (conn?.apiKey ?? globalKey));
    }),
    chat: overrides.chat ?? vi.fn().mockResolvedValue('专属欢迎语！'),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('tk'),
    sendWelcomeMsg: overrides.sendWelcomeMsg ?? vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const agentResolver = new AgentResolverService(prisma as any, settings as any);
  // 福利发放 mock：默认不发放（null）；overrides.benefit 注入发放结果测卡片/文案接线
  const benefitService = {
    issueForContact: vi.fn().mockResolvedValue(overrides.benefit ?? null),
  };
  return { prisma, settings, llmClient, wecomApi, agentResolver, benefitService };
}

function createService(deps: ReturnType<typeof buildDeps>) {
  return new WelcomeMessageService(
    deps.prisma as any,
    deps.settings as any,
    deps.llmClient as any,
    deps.wecomApi as any,
    deps.agentResolver as any,
    deps.benefitService as any,
  );
}

describe('WelcomeMessageService', () => {
  // mock contact 无 userId（陌生人场景为主）；OneID 归并等待窗口置 0 避免拖慢用例
  WELCOME_TIMING.oneidMergeWaitMs = 0;
  afterEach(() => vi.restoreAllMocks());

  it('profile 禁用 → 不查客户不发消息', async () => {
    const deps = buildDeps({ profile: { enabled: false } });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.prisma.contact.findUnique).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
  });

  it('已发过（metadata.welcomeSentAt）→ 幂等跳过', async () => {
    const deps = buildDeps({
      contactMeta: { welcomeSentAt: '2026-01-01T00:00:00Z', welcomeStatus: 'SENT' },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
  });

  it('正常链路：claim-before-send → LLM → send → SENT', async () => {
    const deps = buildDeps();
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });

    // claim 在 send 之前
    expect(deps.prisma.contact.update).toHaveBeenCalledBefore(deps.wecomApi.sendWelcomeMsg as any);
    expect(deps.prisma.contact.update.mock.calls[0][0].data.metadata.welcomeStatus).toBe('PENDING');

    // LLM prompt 带上下文，send body 形状正确
    const chatBody = deps.llmClient.chat.mock.calls[0][0];
    expect(chatBody.userContent).toContain('莉莉');
    expect(chatBody.userContent).toContain('修护精华、安瓶面霜');
    expect(chatBody.userContent).toContain('618 包裹卡');
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: '专属欢迎语！',
    });

    const finalPatch =
      deps.prisma.contact.update.mock.calls[deps.prisma.contact.update.mock.calls.length - 1][0]
        .data.metadata;
    expect(finalPatch.welcomeStatus).toBe('SENT');
    expect(finalPatch.welcomeSentAt).toBeTruthy();
  });

  it('LLM 失败 → fallbackText 变量替换兜底', async () => {
    const deps = buildDeps({ chat: vi.fn().mockRejectedValue(new Error('timeout')) });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: '你好 莉莉，买了 修护精华、安瓶面霜，来自 618 包裹卡',
    });
  });

  it('LLM 失败且 fallbackText 为空 → 硬编码默认文案', async () => {
    const deps = buildDeps({
      chat: vi.fn().mockRejectedValue(new Error('timeout')),
      profile: {
        enabled: true,
        personaPrompt: null,
        fallbackText: null,
        llmModel: null,
        llmTemperature: null,
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
    expect(content).toContain('专属顾问');
    expect(content).not.toContain('{{');
  });

  it('LLM 未配置 → 直接走兜底模板', async () => {
    const deps = buildDeps({ llmConfigured: false });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.llmClient.chat).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalled();
  });

  it('OneID 已归并 → 昵称用小程序 User 昵称 + 老客户口吻，不再等待重查', async () => {
    const deps = buildDeps({
      contact: {
        id: 'c1',
        openId: 'wmX',
        nickname: '莉莉',
        utmSource: 'lc_abc',
        metadata: { liveCodeId: 'lc1' },
        userId: 'u1',
        user: { nickname: '王小微' },
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const chatBody = deps.llmClient.chat.mock.calls[0][0];
    expect(chatBody.userContent).toContain('王小微');
    expect(chatBody.userContent).toContain('老客户');
    expect(deps.prisma.contact.findUnique).toHaveBeenCalledTimes(1);
  });

  it('OneID 未归并（陌生人）→ 等待窗口后重查，仍用企微昵称', async () => {
    WELCOME_TIMING.oneidMergeWaitMs = 5;
    try {
      const deps = buildDeps();
      await createService(deps).sendWelcome({
        corpId: 'corp',
        externalUserId: 'wmX',
        welcomeCode: 'WC1',
      });
      const chatBody = deps.llmClient.chat.mock.calls[0][0];
      expect(chatBody.userContent).toContain('莉莉');
      expect(chatBody.userContent).toContain('新朋友');
      expect(deps.prisma.contact.findUnique).toHaveBeenCalledTimes(2);
    } finally {
      WELCOME_TIMING.oneidMergeWaitMs = 0;
    }
  });

  it('sendWelcomeMsg 失败 → metadata FAILED + welcomeError，不重抛', async () => {
    const deps = buildDeps({ sendWelcomeMsg: vi.fn().mockRejectedValue(new Error('api down')) });
    await expect(
      createService(deps).sendWelcome({
        corpId: 'corp',
        externalUserId: 'wmX',
        welcomeCode: 'WC1',
      }),
    ).resolves.toBeUndefined();
    const finalPatch =
      deps.prisma.contact.update.mock.calls[deps.prisma.contact.update.mock.calls.length - 1][0]
        .data.metadata;
    expect(finalPatch.welcomeStatus).toBe('FAILED');
    expect(finalPatch.welcomeError).toContain('api down');
  });

  it('secret 未配置 → SKIPPED', async () => {
    const deps = buildDeps();
    deps.settings.get = vi.fn(() => '');
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const finalPatch =
      deps.prisma.contact.update.mock.calls[deps.prisma.contact.update.mock.calls.length - 1][0]
        .data.metadata;
    expect(finalPatch.welcomeStatus).toBe('SKIPPED');
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
  });

  it('场景关联 LlmConfig → chat 用场景连接/模型/温度（回归：修复前 welcome 不读 llmConfigId）', async () => {
    const deps = buildDeps({
      profile: { enabled: true, llmConfigId: 'cfg1', llmTemperature: 0.9 },
      llmConfig: {
        id: 'cfg1',
        enabled: true,
        apiUrl: 'https://scene.x.com/v1',
        apiKey: 'sk-scene',
        model: 'scene-model',
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const chatBody = deps.llmClient.chat.mock.calls[0][0];
    expect(chatBody.apiUrl).toBe('https://scene.x.com/v1');
    expect(chatBody.apiKey).toBe('sk-scene');
    expect(chatBody.model).toBe('scene-model');
    expect(chatBody.temperature).toBe(0.9);
    expect(deps.llmClient.isConfigured).toHaveBeenCalledWith({
      apiUrl: 'https://scene.x.com/v1',
      apiKey: 'sk-scene',
    });
  });

  it('无关联 → chat 走全局连接（resolver 回落全局）', async () => {
    const deps = buildDeps();
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const chatBody = deps.llmClient.chat.mock.calls[0][0];
    expect(chatBody.apiUrl).toBe('https://global.x.com');
    expect(chatBody.apiKey).toBe('sk-global');
  });

  it('场景关联 LlmConfig 且全局未配置 → 仍可用场景连接生成（不再被迫兜底）', async () => {
    const deps = buildDeps({
      llmConfigured: false,
      profile: { enabled: true, llmConfigId: 'cfg1' },
      llmConfig: {
        id: 'cfg1',
        enabled: true,
        apiUrl: 'https://scene.x.com/v1',
        apiKey: 'sk-scene',
        model: 'scene-model',
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.llmClient.chat).toHaveBeenCalled();
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: '专属欢迎语！',
    });
  });

  it('活码绑券新客 → 福利发放 + 欢迎语带小程序卡片 + 文案注入福利行', async () => {
    const deps = buildDeps({
      benefit: {
        kind: 'COUPON',
        productName: '润透保湿套组',
        card: {
          appid: 'wx123',
          title: '包裹专享好礼：润透保湿套组',
          picMediaId: 'MEDIA',
          page: 'pages/coupon/redeem.html?token=tok123',
        },
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    // 福利结果透传：文案上下文带福利商品、卡片随 sendWelcomeMsg 发出
    expect(deps.benefitService.issueForContact).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1' }),
    );
    const chatArgs = deps.llmClient.chat.mock.calls[0][0];
    expect(chatArgs.userContent).toContain('润透保湿套组');
    expect(chatArgs.userContent).toContain('引导点击卡片领取');
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith(
      'tk',
      expect.objectContaining({
        code: 'WC1',
        miniprogram: expect.objectContaining({
          picMediaId: 'MEDIA',
          page: expect.stringContaining('token=tok123'),
        }),
      }),
    );
  });

  it('COUPON 兜底文案 → 追加「领取专属好礼」句（现状口径）', async () => {
    const deps = buildDeps({
      chat: vi.fn().mockRejectedValue(new Error('timeout')),
      benefit: { kind: 'COUPON', productName: '润透保湿套组', card: null },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
    expect(content).toContain('点击下方卡片即可领取您的专属好礼～');
  });

  it('PRODUCT 卡 → LLM 引导「看看这件{商品名}」+ 兜底追加句 + 卡片随发', async () => {
    const deps = buildDeps({
      benefit: {
        kind: 'PRODUCT',
        productName: '焕能精华',
        card: {
          appid: 'wx123',
          title: '焕能精华',
          picMediaId: 'MEDIA',
          page: 'pages/product/detail.html?id=p1',
        },
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const chatArgs = deps.llmClient.chat.mock.calls[0][0];
    expect(chatArgs.userContent).toContain('点击下方卡片看看这件焕能精华');
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith(
      'tk',
      expect.objectContaining({
        code: 'WC1',
        miniprogram: expect.objectContaining({
          page: 'pages/product/detail.html?id=p1',
          title: '焕能精华',
        }),
      }),
    );
    // 兜底分档：LLM 失败时同样带商品卡追加句
    const fallbackDeps = buildDeps({
      chat: vi.fn().mockRejectedValue(new Error('timeout')),
      benefit: { kind: 'PRODUCT', productName: '焕能精华', card: null },
    });
    await createService(fallbackDeps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(fallbackDeps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toContain(
      '点击下方卡片看看这件焕能精华～',
    );
  });

  it('SKIN 卡 → LLM 引导测肤 + 兜底追加句，文案不提商品福利', async () => {
    const deps = buildDeps({
      benefit: {
        kind: 'SKIN',
        card: {
          appid: 'wx123',
          title: '免费测测你的肤质',
          picMediaId: 'MEDIA',
          page: 'pages/skin/index.html',
        },
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const chatArgs = deps.llmClient.chat.mock.calls[0][0];
    expect(chatArgs.userContent).toContain('免费测测你的肤质');
    const fallbackDeps = buildDeps({
      chat: vi.fn().mockRejectedValue(new Error('timeout')),
      benefit: { kind: 'SKIN', card: null },
    });
    await createService(fallbackDeps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const content = fallbackDeps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
    expect(content).toContain('点击下方卡片免费测测你的肤质～');
    expect(content).not.toContain('专属好礼');
  });

  it('NONE 卡 → 无卡片（纯文本），文案不引导卡片', async () => {
    const deps = buildDeps({ benefit: { kind: 'NONE', card: null } });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: '专属欢迎语！',
    });
    const chatArgs = deps.llmClient.chat.mock.calls[0][0];
    expect(chatArgs.userContent).toContain('不要引导点击卡片');
    const fallbackDeps = buildDeps({
      chat: vi.fn().mockRejectedValue(new Error('timeout')),
      benefit: { kind: 'NONE', card: null },
    });
    await createService(fallbackDeps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(fallbackDeps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).not.toContain(
      '点击下方卡片',
    );
  });

  it('老客（userId 已归并）→ 福利发放照常调用（口径翻转：首次加好友即发放，isKnown 仅驱动文案）', async () => {
    const deps = buildDeps({
      contact: {
        id: 'c1',
        openId: 'wmX',
        nickname: '莉莉',
        utmSource: 'lc_abc',
        metadata: { liveCodeId: 'lc1' },
        userId: 'u1',
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.benefitService.issueForContact).toHaveBeenCalledTimes(1);
    expect(deps.benefitService.issueForContact).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1' }),
    );
    // 老客口径保留在欢迎语文案上（见「老客户」口吻用例），不再拦截发券
  });
});
