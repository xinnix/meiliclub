import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WELCOME_TEXT,
  WELCOME_MESSAGE_TEXT_KEY,
  WELCOME_SCENE_TEMPLATES_KEY,
} from '@meiliclub/shared';
import { WELCOME_TIMING, WelcomeMessageService } from './welcome-message.service';

const TIMING_DEFAULTS = { ...WELCOME_TIMING };

function buildDeps(overrides: Record<string, any> = {}) {
  const contactMeta: Record<string, any> = overrides.contactMeta ?? { liveCodeId: 'lc1' };
  const prisma = {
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
  const settings = {
    get: vi.fn((key: string) => {
      if (key === 'WX_WORK_SIDEBAR_SECRET') return overrides.secret ?? 'secret-x';
      if (key === WELCOME_MESSAGE_TEXT_KEY) return overrides.template;
      return overrides.settings?.[key];
    }),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('tk'),
    sendWelcomeMsg: overrides.sendWelcomeMsg ?? vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const benefitService = {
    issueForContact:
      overrides.issueForContact ?? vi.fn().mockResolvedValue(overrides.benefit ?? null),
  };
  return { prisma, settings, wecomApi, benefitService };
}

function createService(deps: ReturnType<typeof buildDeps>) {
  return new WelcomeMessageService(
    deps.prisma as any,
    deps.settings as any,
    deps.wecomApi as any,
    deps.benefitService as any,
  );
}

const lastPatch = (deps: ReturnType<typeof buildDeps>) => {
  const calls = deps.prisma.contact.update.mock.calls;
  return calls[calls.length - 1][0].data.metadata;
};

describe('WelcomeMessageService 固定文案欢迎语', () => {
  beforeEach(() => {
    Object.assign(WELCOME_TIMING, TIMING_DEFAULTS);
  });
  afterEach(() => {
    Object.assign(WELCOME_TIMING, TIMING_DEFAULTS);
    vi.restoreAllMocks();
  });

  it('已发送（welcomeStatus=SENT）→ 幂等跳过', async () => {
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

  it('历史仅 welcomeSentAt 无 welcomeStatus → 仍按已发跳过', async () => {
    const deps = buildDeps({ contactMeta: { welcomeSentAt: '2026-01-01T00:00:00Z' } });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
  });

  it('上次失败（FAILED）→ 企微重试回调可重新发送，成功后 SENT', async () => {
    const deps = buildDeps({
      contactMeta: {
        welcomeSentAt: '2026-01-01T00:00:00Z',
        welcomeStatus: 'FAILED',
        welcomeError: 'old err',
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledTimes(1);
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('SENT');
    expect(finalMeta.welcomeSentAt).toBeTruthy();
    expect(finalMeta.welcomeError).toBeUndefined();
  });

  it('正常链路：固定文案渲染（不调 LLM）→ claim → send → SENT', async () => {
    const deps = buildDeps({
      template: '你好 {{nickname}}，买了 {{skuNames}}，来自 {{channel}}',
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });

    // claim 在 send 之前，仅写 attempt（不提前写 welcomeSentAt）
    expect(deps.prisma.contact.update).toHaveBeenCalledBefore(deps.wecomApi.sendWelcomeMsg as any);
    const claimMeta = deps.prisma.contact.update.mock.calls[0][0].data.metadata;
    expect(claimMeta.welcomeStatus).toBe('PENDING');
    expect(claimMeta.welcomeAttemptAt).toBeTruthy();
    expect(claimMeta.welcomeSentAt).toBeUndefined();

    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: '你好 莉莉，买了 修护精华、安瓶面霜，来自 618 包裹卡',
    });
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('SENT');
    expect(finalMeta.welcomeSentAt).toBeTruthy();
  });

  it('固定文案未配置 → DEFAULT_WELCOME_TEXT 默认模板兜底', async () => {
    const deps = buildDeps();
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
    expect(content).toBe(DEFAULT_WELCOME_TEXT);
    expect(content).not.toContain('{{');
  });

  it('未知变量替换为空串 + benefitProduct / isKnown 可用', async () => {
    const deps = buildDeps({
      template: '{{nickname}}/{{unknownVar}}/{{isKnown}}/{{benefitProduct}}',
      contact: {
        id: 'c1',
        openId: 'wmX',
        nickname: '莉莉',
        utmSource: 'lc_abc',
        metadata: { liveCodeId: 'lc1' },
        userId: 'u1',
        user: { nickname: '王小微' },
      },
      benefit: { kind: 'COUPON', productName: '润透保湿套组', card: null },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
    expect(content).toContain('王小微//true/润透保湿套组');
    // 券卡降级无卡：不追加「点击下方卡片」，改为无卡安慰话术
    expect(content).not.toContain('点击下方卡片');
    expect(content).toContain('专属好礼正在为您准备中，稍后由专属顾问发给您～');
  });

  it('COUPON / PRODUCT / SKIN 卡片缺失（card=null）→ 不追加指向不存在卡片的引导句', async () => {
    const cases: Array<[string, string, string]> = [
      ['COUPON', '润透保湿套组', '专属好礼正在为您准备中，稍后由专属顾问发给您～'],
      ['PRODUCT', '焕能精华', ''],
      ['SKIN', undefined, ''],
    ];
    for (const [kind, productName, expected] of cases) {
      const deps = buildDeps({
        template: '欢迎',
        benefit: { kind, productName, card: null },
      });
      await createService(deps).sendWelcome({
        corpId: 'corp',
        externalUserId: 'wmX',
        welcomeCode: 'WC1',
      });
      const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
      expect(content).not.toContain('点击下方卡片');
      if (expected) expect(content).toContain(expected);
      expect(deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].miniprogram).toBeUndefined();
    }
  });

  it('sendWelcomeMsg 失败 → FAILED + welcomeError，不重抛，且不保留 welcomeSentAt', async () => {
    const deps = buildDeps({
      contactMeta: { welcomeSentAt: '2026-01-01T00:00:00Z', welcomeStatus: 'FAILED' },
      sendWelcomeMsg: vi.fn().mockRejectedValue(new Error('api down')),
    });
    await expect(
      createService(deps).sendWelcome({
        corpId: 'corp',
        externalUserId: 'wmX',
        welcomeCode: 'WC1',
      }),
    ).resolves.toBeUndefined();
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('FAILED');
    expect(finalMeta.welcomeError).toContain('api down');
    expect(finalMeta.welcomeSentAt).toBeUndefined();
  });

  it('secret 未配置 → SKIPPED', async () => {
    const deps = buildDeps({ secret: '' });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('SKIPPED');
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
  });

  it('OneID 已归并（有 userId）→ 老客户口吻变量且不等待', async () => {
    const deps = buildDeps({
      template: '{{nickname}}',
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
    expect(deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toContain('王小微');
    expect(deps.prisma.contact.findUnique).toHaveBeenCalledTimes(1);
  });

  it('已有企微昵称（未归并）→ 不白等 OneID 窗口直接发', async () => {
    WELCOME_TIMING.oneidMergeWaitMs = 50;
    const deps = buildDeps({ template: '{{nickname}}' });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.prisma.contact.findUnique).toHaveBeenCalledTimes(1);
    expect(deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe('莉莉');
  });

  it('无昵称且未归并 → 等待窗口后重查拿昵称', async () => {
    WELCOME_TIMING.oneidMergeWaitMs = 5;
    const noNickname = {
      id: 'c1',
      openId: 'wmX',
      nickname: null,
      utmSource: null,
      metadata: { liveCodeId: 'lc1' },
    };
    const withNickname = {
      id: 'c1',
      openId: 'wmX',
      nickname: '后来补的昵称',
      utmSource: null,
      metadata: { liveCodeId: 'lc1' },
    };
    const deps = buildDeps({ template: '{{nickname}}' });
    deps.prisma.contact.findUnique
      .mockResolvedValueOnce(noNickname)
      .mockResolvedValueOnce(withNickname);
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.prisma.contact.findUnique).toHaveBeenCalledTimes(2);
    expect(deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe('后来补的昵称');
  });

  it('总预算耗尽 → SKIPPED，不发消息、不发福利', async () => {
    WELCOME_TIMING.totalBudgetMs = 0;
    const deps = buildDeps();
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.benefitService.issueForContact).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendWelcomeMsg).not.toHaveBeenCalled();
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('SKIPPED');
    expect(finalMeta.welcomeError).toContain('预算');
  });

  it('福利构建超时 → 降级纯文字欢迎语发出，记录 SKIPPED 原因', async () => {
    WELCOME_TIMING.totalBudgetMs = 800;
    WELCOME_TIMING.sendReserveMs = 100;
    // 永不 resolve 的福利构建：由看门狗限时放弃（不残留真实定时器）
    const slowBenefit = vi.fn(() => new Promise(() => {}));
    const deps = buildDeps({ issueForContact: slowBenefit });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith('tk', {
      code: 'WC1',
      content: DEFAULT_WELCOME_TEXT,
    });
    const finalMeta = lastPatch(deps);
    expect(finalMeta.welcomeStatus).toBe('SENT');
    expect(finalMeta.welcomeBenefitStatus).toBe('SKIPPED');
    expect(finalMeta.welcomeBenefitSkipReason).toContain('超时');
  });

  it('活码绑券新客 → 福利卡随发 + 模板注入 benefitProduct + 追加引导句', async () => {
    const deps = buildDeps({
      template: '{{nickname}}，送你{{benefitProduct}}',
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
    expect(deps.benefitService.issueForContact).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1', deadlineAt: expect.any(Number) }),
    );
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledWith(
      'tk',
      expect.objectContaining({
        code: 'WC1',
        content: expect.stringContaining(
          '莉莉，送你润透保湿套组 点击下方卡片即可领取您的专属好礼～',
        ),
        miniprogram: expect.objectContaining({ picMediaId: 'MEDIA' }),
      }),
    );
  });

  it('PRODUCT / SKIN / NONE 卡型追加句', async () => {
    const cases: Array<[string, string]> = [
      ['PRODUCT', '点击下方卡片看看这件焕能精华～'],
      ['SKIN', '点击下方卡片免费测测你的肤质～'],
      ['NONE', ''],
    ];
    for (const [kind, expected] of cases) {
      const deps = buildDeps({
        template: '欢迎',
        benefit: {
          kind,
          productName: kind === 'PRODUCT' ? '焕能精华' : undefined,
          card: kind === 'NONE' ? null : { appid: 'wx123', title: 't', picMediaId: 'M', page: 'p' },
        },
      });
      await createService(deps).sendWelcome({
        corpId: 'corp',
        externalUserId: 'wmX',
        welcomeCode: 'WC1',
      });
      const content = deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content;
      if (expected) expect(content).toContain(expected);
      else expect(content).not.toContain('点击下方卡片');
    }
  });

  it('场景模板文案优先：EMPLOYEE_ONLINE 用场景文案，场景只配卡回落全局文案', async () => {
    const sceneTemplates = JSON.stringify({
      EMPLOYEE_ONLINE: { text: '线上欢迎 {{nickname}}，来自 {{channel}}', card: null },
      DIRECT_CARD: { text: null, card: { kind: 'WELCOME_GIFT', welcomeGiftPackId: 'pack-line' } },
    });
    // 线上场景：用场景文案
    const onlineDeps = buildDeps({
      template: '全局文案',
      settings: { [WELCOME_SCENE_TEMPLATES_KEY]: sceneTemplates },
    });
    await createService(onlineDeps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
      welcomeScene: 'EMPLOYEE_ONLINE',
    });
    expect(onlineDeps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe(
      '线上欢迎 莉莉，来自 618 包裹卡',
    );
    // 场景写入 metadata + 透传给福利服务
    expect(lastPatch(onlineDeps).welcomeScene).toBe('EMPLOYEE_ONLINE');
    expect(onlineDeps.benefitService.issueForContact).toHaveBeenCalledWith(
      expect.objectContaining({ scene: 'EMPLOYEE_ONLINE' }),
    );

    // 线下场景：只配了卡 → 文案回落全局
    const directDeps = buildDeps({
      template: '全局文案',
      settings: { [WELCOME_SCENE_TEMPLATES_KEY]: sceneTemplates },
    });
    await createService(directDeps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
      welcomeScene: 'DIRECT_CARD',
    });
    expect(directDeps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe('全局文案');
    expect(lastPatch(directDeps).welcomeScene).toBe('DIRECT_CARD');
    expect(directDeps.benefitService.issueForContact).toHaveBeenCalledWith(
      expect.objectContaining({ scene: 'DIRECT_CARD' }),
    );
  });

  it('场景未配置 / DEFAULT → 回落全局文案（现状不变）', async () => {
    const sceneTemplates = JSON.stringify({
      EMPLOYEE_ONLINE: { text: '线上文案', card: null },
    });
    const depsDirect = buildDeps({
      template: '全局文案',
      settings: { [WELCOME_SCENE_TEMPLATES_KEY]: sceneTemplates },
    });
    await createService(depsDirect).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
      welcomeScene: 'DIRECT_CARD',
    });
    expect(depsDirect.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe('全局文案');

    const depsDefault = buildDeps({
      template: '全局文案',
      settings: { [WELCOME_SCENE_TEMPLATES_KEY]: sceneTemplates },
    });
    await createService(depsDefault).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
    });
    expect(depsDefault.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe('全局文案');
    expect(lastPatch(depsDefault).welcomeScene).toBe('DEFAULT');
  });

  it('场景文案为空 → 全局也未配置则回落 DEFAULT_WELCOME_TEXT', async () => {
    const deps = buildDeps({
      settings: {
        [WELCOME_SCENE_TEMPLATES_KEY]: JSON.stringify({
          EMPLOYEE_ONLINE: { text: '  ', card: null },
        }),
      },
    });
    await createService(deps).sendWelcome({
      corpId: 'corp',
      externalUserId: 'wmX',
      welcomeCode: 'WC1',
      welcomeScene: 'EMPLOYEE_ONLINE',
    });
    expect(deps.wecomApi.sendWelcomeMsg.mock.calls[0][1].content).toBe(DEFAULT_WELCOME_TEXT);
  });

  it('同进程并发重复回调（in-flight）→ 只发一次', async () => {
    let release!: () => void;
    const sendWelcomeMsg = vi.fn(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ errcode: 0 });
        }),
    );
    const deps = buildDeps({ sendWelcomeMsg });
    const service = createService(deps);
    const p1 = service.sendWelcome({ corpId: 'corp', externalUserId: 'wmX', welcomeCode: 'WC1' });
    await vi.waitFor(() => expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledTimes(1));
    await service.sendWelcome({ corpId: 'corp', externalUserId: 'wmX', welcomeCode: 'WC1' });
    release();
    await p1;
    expect(deps.wecomApi.sendWelcomeMsg).toHaveBeenCalledTimes(1);
  });
});
