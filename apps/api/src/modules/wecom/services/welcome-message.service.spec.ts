import { afterEach, describe, expect, it, vi } from 'vitest';
import { WelcomeMessageService } from './welcome-message.service';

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
    contact: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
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
  const settings = { get: vi.fn(() => 'secret-x') };
  const llmClient = {
    isConfigured: vi.fn(() => overrides.llmConfigured ?? true),
    chat: overrides.chat ?? vi.fn().mockResolvedValue('专属欢迎语！'),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('tk'),
    sendWelcomeMsg: overrides.sendWelcomeMsg ?? vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  return { prisma, settings, llmClient, wecomApi };
}

function createService(deps: ReturnType<typeof buildDeps>) {
  return new WelcomeMessageService(
    deps.prisma as any,
    deps.settings as any,
    deps.llmClient as any,
    deps.wecomApi as any,
  );
}

describe('WelcomeMessageService', () => {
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
});
