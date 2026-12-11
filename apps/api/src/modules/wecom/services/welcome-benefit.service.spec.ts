import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WELCOME_DEFAULT_CARD_KEY,
  WELCOME_SKIN_COVER_URL_KEY,
  truncateUtf8Bytes,
  WelcomeBenefitService,
} from './welcome-benefit.service';

const ACTIVE_TEMPLATE = {
  id: 'tpl1',
  name: '焕新礼遇',
  status: 'ACTIVE',
  deletedAt: null,
  totalCount: null,
  validDays: 7,
  product: { name: '润透保湿套组', coverImage: 'images/x.jpg', status: 'ACTIVE' },
};

/** 默认策略：SUGGEST_COUPON + 绑 ACTIVE_TEMPLATE（欢迎福利合法形态） */
const COUPON_STRATEGY = {
  id: 'strat1',
  name: '包裹卡新客礼',
  status: 'ENABLED',
  deletedAt: null,
  action: 'SUGGEST_COUPON',
  couponTemplateId: 'tpl1',
  couponTemplate: ACTIVE_TEMPLATE,
};

function buildDeps(overrides: Record<string, any> = {}) {
  const meta = { ...(overrides.meta ?? { liveCodeId: 'lc1' }) };
  const prisma = {
    liveCode: {
      // 显式传 null = 活码行已删；?? 会把 null 换回默认值，必须按键存在性判断
      findUnique: vi
        .fn()
        .mockResolvedValue(
          'liveCode' in overrides
            ? overrides.liveCode
            : { state: 'lf-package', welcomeStrategyId: 'strat1', welcomeCard: null },
        ),
    },
    marketingStrategy: {
      // 显式传 null = 策略停用/未配置；?? 会把 null 换回默认值，必须按键存在性判断
      findFirst: vi
        .fn()
        .mockResolvedValue('strategy' in overrides ? overrides.strategy : COUPON_STRATEGY),
    },
    product: {
      // 显式传 null = 商品不存在
      findUnique: vi
        .fn()
        .mockResolvedValue(
          'product' in overrides
            ? overrides.product
            : { name: '焕能精华', coverImage: 'images/p.jpg', status: 'ACTIVE' },
        ),
    },
    coupon: {
      count: vi.fn().mockResolvedValue(overrides.issuedCount ?? 0),
      create: overrides.couponCreate ?? vi.fn().mockResolvedValue({ id: 'cpn1', token: 'tok123' }),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const settings = {
    get: vi.fn((key: string) => {
      const defaults = {
        MINIAPP_APPID: 'wx123',
        WX_WORK_SIDEBAR_SECRET: 'sec',
        SERVER_URL: 'https://api.x.com',
      } as Record<string, string>;
      return overrides.settings?.[key] ?? defaults[key];
    }),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('tk'),
    uploadTempImage: overrides.uploadTempImage ?? vi.fn().mockResolvedValue({ media_id: 'MEDIA' }),
  };
  return { prisma, settings, wecomApi, meta };
}

function createService(deps: ReturnType<typeof buildDeps>) {
  return new WelcomeBenefitService(deps.prisma as any, deps.settings as any, deps.wecomApi as any);
}

/** stub 全局 fetch（封面图拉取） */
function stubFetch(ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({ ok, arrayBuffer: async () => new ArrayBuffer(8) });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('WelcomeBenefitService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('未配置卡型 + 活码绑定策略（现状口径）→ 发券，来源标记 livecode:{state}', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(deps.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          templateId: 'tpl1',
          contactId: 'c1',
          issuedByMemberUserid: 'livecode:lf-package',
        }),
      }),
    );
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(result?.kind).toBe('COUPON');
    expect(result?.productName).toBe('润透保湿套组');
    expect(result?.card?.page).toContain('token=tok123');
    expect(result?.card?.title).toBe('专属好礼：润透保湿套组');
    expect(result?.card?.picMediaId).toBe('MEDIA');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/x.jpg');
  });

  it('未配置卡型 + 直加 + 全局默认策略（现状口径）→ 发券，来源标记 welcome_default:{企微userid}', async () => {
    stubFetch();
    const deps = buildDeps({ meta: {} });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    // 活码查询不发生；策略按全局默认条件解析
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.marketingStrategy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isWelcomeDefault: true, status: 'ENABLED' }),
      }),
    );
    expect(deps.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          issuedByMemberUserid: 'welcome_default:emp1',
        }),
      }),
    );
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(result?.kind).toBe('COUPON');
  });

  it('未配置卡型 + 直加 + 无全局默认策略 → SKIPPED「未配置全局默认欢迎福利策略」', async () => {
    const deps = buildDeps({ meta: {}, strategy: null });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitStatus: 'SKIPPED',
            welcomeBenefitSkipReason: '未配置全局默认欢迎福利策略',
          }),
        }),
      }),
    );
  });

  it('未配置卡型 + 活码未绑券 → null（常态静默，不产 SKIPPED 记录）', async () => {
    const deps = buildDeps({
      liveCode: { state: 'kf', welcomeStrategyId: null, welcomeCard: null },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('显式 NONE（活码 welcomeCard）→ 无卡纯文本，不查策略不发券', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeStrategyId: 'strat1', welcomeCard: { kind: 'NONE' } },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('全局默认显式 NONE（直加）→ 无卡纯文本，不查策略', async () => {
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"NONE"}' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
  });

  it('显式 COUPON → 发券（kind=COUPON，title 可被配置覆盖）', async () => {
    stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: 'strat1',
        welcomeCard: { kind: 'COUPON', title: '新客专享' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card?.title).toBe('新客专享');
    expect(result?.card?.page).toContain('token=tok123');
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
  });

  it('全局默认显式 COUPON（直加）→ 仍解析 isWelcomeDefault 策略发券', async () => {
    stubFetch();
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"COUPON"}' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(result?.kind).toBe('COUPON');
    expect(deps.prisma.marketingStrategy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isWelcomeDefault: true }),
      }),
    );
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
  });

  it('全局默认 COUPON + 无策略 → SKIPPED（降级纯文本）', async () => {
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"COUPON"}' },
      strategy: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '未配置全局默认欢迎福利策略',
          }),
        }),
      }),
    );
  });

  it('PRODUCT 卡 + 商品在售 → 商品卡（title=商品名，page 直指详情页，不发券）', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      product: { name: '焕能精华', coverImage: 'images/p.jpg', status: 'ACTIVE' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(deps.prisma.product.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p1' } }),
    );
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.productName).toBe('焕能精华');
    expect(result?.card?.title).toBe('焕能精华');
    expect(result?.card?.page).toBe('pages/product/detail.html?id=p1');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/p.jpg');
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
  });

  it('PRODUCT 卡 + 自定义 title 与超长商品名 → title 用配置值，>64 字节截断保护', async () => {
    stubFetch();
    const longName = '超'.repeat(60); // 60 字 × 3 字节 = 180 字节
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1', title: '本周主推' },
      },
      product: { name: longName, coverImage: null, status: 'ACTIVE' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.card?.title).toBe('本周主推');
    // 无自定义 title 时截断保护（覆盖 helper 边界：不劈开多字节字符）
    expect(truncateUtf8Bytes(longName, 64)).toHaveLength(21);
    expect(Buffer.byteLength(truncateUtf8Bytes(longName, 64), 'utf8')).toBeLessThanOrEqual(64);
  });

  it('全局默认 PRODUCT（直加无活码归因）→ 商品卡', async () => {
    stubFetch();
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"PRODUCT","productId":"p9"}' },
      product: { name: '身体乳', coverImage: 'images/b.jpg', status: 'ACTIVE' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.card?.page).toBe('pages/product/detail.html?id=p9');
  });

  it('PRODUCT 商品下架 → SKIPPED「欢迎商品不存在或已下架」降级纯文本', async () => {
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      product: { name: '焕能精华', coverImage: 'images/p.jpg', status: 'DRAFT' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitStatus: 'SKIPPED',
            welcomeBenefitSkipReason: '欢迎商品不存在或已下架',
          }),
        }),
      }),
    );
  });

  it('PRODUCT 商品不存在 → SKIPPED 降级纯文本', async () => {
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p404' },
      },
      product: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
  });

  it('SKIN 卡 → 封面走 WELCOME_SKIN_CARD_COVER_URL，title/page 缺省值', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'SKIN' },
      },
      settings: { [WELCOME_SKIN_COVER_URL_KEY]: 'https://cdn.x.com/skin-cover.png' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('SKIN');
    expect(result?.card?.title).toBe('免费测测你的肤质');
    expect(result?.card?.page).toBe('pages/skin/index.html');
    expect(fetchMock.mock.calls[0][0]).toBe('https://cdn.x.com/skin-cover.png');
  });

  it('SKIN 卡未配置封面 → 回落内置默认封面', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'SKIN' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('SKIN');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/default-card-cover.png');
  });

  it('SKIN 封面拉取失败 → kind NONE 降级纯文本', async () => {
    stubFetch(false);
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'SKIN' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
  });

  it('券卡封面/素材上传失败 → 券照发，卡片降级 null（kind 仍 COUPON）', async () => {
    stubFetch(false);
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card).toBeNull();
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
  });

  it('策略停用 → SKIPPED（现状口径）', async () => {
    const deps = buildDeps({ strategy: null });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({ welcomeBenefitStatus: 'SKIPPED' }),
        }),
      }),
    );
  });

  it('积分策略（GRANT_POINTS）→ SKIPPED（加好友时点无 User 落点，欢迎流程不执行）', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        action: 'GRANT_POINTS',
        couponTemplate: null,
        couponTemplateId: null,
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '欢迎福利暂仅支持兑换卡策略',
          }),
        }),
      }),
    );
  });

  it('策略启用但模板停用 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        couponTemplate: { ...ACTIVE_TEMPLATE, status: 'ARCHIVED' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('绑定商品下架 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        couponTemplate: {
          ...ACTIVE_TEMPLATE,
          product: { ...ACTIVE_TEMPLATE.product, status: 'DRAFT' },
        },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('发放上限已满 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: { ...COUPON_STRATEGY, couponTemplate: { ...ACTIVE_TEMPLATE, totalCount: 50 } },
      issuedCount: 50,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('token 唯一冲突 → 重试后再发放（P2002 镜像 SidebarCouponService）', async () => {
    stubFetch();
    let calls = 0;
    const deps = buildDeps({
      couponCreate: vi.fn().mockImplementation(async () => {
        calls += 1;
        if (calls === 1) {
          const err: any = new Error('dup');
          err.code = 'P2002';
          throw err;
        }
        return { id: 'cpn1', token: 'tok456' };
      }),
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(deps.meta.welcomeCouponToken).toBe('tok456');
    expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(2);
  });

  it('福利流程异常 → 吞掉返回 null（不阻断欢迎语）', async () => {
    const deps = buildDeps({
      liveCode: undefined,
    });
    // liveCode.findUnique 抛异常场景
    (deps.prisma.liveCode.findUnique as any).mockRejectedValue(new Error('db down'));
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
  });
});
