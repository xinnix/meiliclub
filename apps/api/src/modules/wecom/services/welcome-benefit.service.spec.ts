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

function buildDeps(overrides: Record<string, any> = {}) {
  const meta = { ...(overrides.meta ?? { liveCodeId: 'lc1' }) };
  const prisma = {
    liveCode: {
      // 显式传 null = 活码行已删；?? 会把 null 换回默认值，必须按键存在性判断
      findUnique: vi
        .fn()
        .mockResolvedValue(
          'liveCode' in overrides ? overrides.liveCode : { state: 'lf-package', welcomeCard: null },
        ),
    },
    couponTemplate: {
      // 显式传 null = 模板不存在
      findUnique: vi
        .fn()
        .mockResolvedValue('template' in overrides ? overrides.template : ACTIVE_TEMPLATE),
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
      findFirst: vi.fn().mockResolvedValue(overrides.couponFindFirst ?? null),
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

const GLOBAL_COUPON = JSON.stringify({ kind: 'COUPON', couponTemplateId: 'tpl1' });

describe('WelcomeBenefitService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('活码覆盖 COUPON → 按 couponTemplateId 发券，来源标记 livecode:{state}', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf-package',
        welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(deps.prisma.couponTemplate.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tpl1' } }),
    );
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
    expect(deps.meta.welcomeCouponId).toBe('cpn1');
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(deps.meta.welcomeCouponTemplateId).toBe('tpl1');
    expect(result?.kind).toBe('COUPON');
    expect(result?.productName).toBe('润透保湿套组');
    expect(result?.card?.page).toContain('token=tok123');
    expect(result?.card?.title).toBe('专属好礼：润透保湿套组');
    expect(result?.card?.picMediaId).toBe('MEDIA');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/x.jpg');
  });

  it('到达时间预算截止点 → 跳过福利发放并记 SKIPPED 原因（不再查模板/发券）', async () => {
    const deps = buildDeps({
      liveCode: {
        state: 'lf-package',
        welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      deadlineAt: Date.now() - 1,
    });
    expect(result).toBeNull();
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.meta.welcomeBenefitStatus).toBe('SKIPPED');
    expect(deps.meta.welcomeBenefitSkipReason).toContain('预算');
  });

  it('活码未覆盖（welcomeCard=null）→ 回落全局默认 COUPON，来源仍按活码 state', async () => {
    stubFetch();
    const deps = buildDeps({
      liveCode: { state: 'lf-package', welcomeCard: null },
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(deps.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ issuedByMemberUserid: 'livecode:lf-package' }),
      }),
    );
    expect(result?.kind).toBe('COUPON');
    expect(deps.meta.welcomeCouponTemplateId).toBe('tpl1');
  });

  it('活码未覆盖 + 全局默认 NONE → 纯文本无卡，不查模板', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf-package', welcomeCard: null },
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"NONE"}' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('活码未覆盖 + 全局默认未配置 → null（纯文本，不产 SKIPPED 记录）', async () => {
    const deps = buildDeps({
      liveCode: { state: 'kf', welcomeCard: null },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('直加（无 liveCodeId）+ 全局默认 COUPON → 发券，来源标记 welcome_default:{企微userid}', async () => {
    stubFetch();
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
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

  it('直加 + 无全局默认 → null（纯文本，不产 SKIPPED 记录）', async () => {
    const deps = buildDeps({ meta: {} });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('liveCodeId 找不到活码行 → 按直加处理（全局默认），来源 welcome_default', async () => {
    stubFetch();
    const deps = buildDeps({
      liveCode: null,
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(deps.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ issuedByMemberUserid: 'welcome_default:direct' }),
      }),
    );
    expect(result?.kind).toBe('COUPON');
  });

  it('活码显式 NONE → 无卡纯文本，不查模板不发券', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'NONE' } },
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('全局默认显式 NONE（直加）→ 无卡纯文本，不查模板', async () => {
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
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
  });

  it('活码覆盖 COUPON + 自定义 title → title 被配置覆盖', async () => {
    stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf-package',
        welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1', title: '新客专享' },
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
    expect(deps.meta.welcomeCouponTemplateId).toBe('tpl1');
  });

  it('全局默认 COUPON（直加）→ 按配置的券模板发券', async () => {
    stubFetch();
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      ownerWecomUserid: 'emp1',
    });
    expect(result?.kind).toBe('COUPON');
    expect(deps.prisma.couponTemplate.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tpl1' } }),
    );
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(deps.meta.welcomeCouponTemplateId).toBe('tpl1');
  });

  it('坏值 welcomeCard（COUPON 缺 couponTemplateId）按未配置处理 → 回落全局默认', async () => {
    stubFetch();
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON' } },
      settings: { [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('COUPON');
    expect(deps.meta.welcomeCouponTemplateId).toBe('tpl1');
  });

  it('券模板缺失 → SKIPPED「福利模板不存在或未启用」', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl404' } },
      template: null,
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
            welcomeBenefitStatus: 'SKIPPED',
            welcomeBenefitSkipReason: '福利模板不存在或未启用',
          }),
        }),
      }),
    );
  });

  it('券模板停用/已删 → SKIPPED「福利模板不存在或未启用」', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
      template: { ...ACTIVE_TEMPLATE, status: 'ARCHIVED' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.meta.welcomeBenefitSkipReason).toBe('福利模板不存在或未启用');
  });

  it('绑定商品下架 → SKIPPED「福利绑定商品已下架」', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
      template: {
        ...ACTIVE_TEMPLATE,
        product: { ...ACTIVE_TEMPLATE.product, status: 'DRAFT' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.meta.welcomeBenefitSkipReason).toBe('福利绑定商品已下架');
  });

  it('发放上限已满 → SKIPPED「福利已达发放上限」', async () => {
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
      template: { ...ACTIVE_TEMPLATE, totalCount: 50 },
      issuedCount: 50,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.meta.welcomeBenefitSkipReason).toBe('福利已达发放上限');
  });

  it('PRODUCT 卡 + 商品在售 → 商品卡（title=商品名，page 直指详情页，不发券）', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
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
    expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
  });

  it('PRODUCT 卡 + 自定义 title 与超长商品名 → title 用配置值，>64 字节截断保护', async () => {
    stubFetch();
    const longName = '超'.repeat(60); // 60 字 × 3 字节 = 180 字节
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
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
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card).toBeNull();
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
  });

  it('token 唯一冲突 → 重试后再发放（P2002 镜像 SidebarCouponService）', async () => {
    stubFetch();
    let calls = 0;
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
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
    const deps = buildDeps({});
    // liveCode.findUnique 抛异常场景
    (deps.prisma.liveCode.findUnique as any).mockRejectedValue(new Error('db down'));
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
  });

  describe('欢迎券幂等（同一 Contact 终身只发一张）', () => {
    const couponCard = { kind: 'COUPON', couponTemplateId: 'tpl1' } as const;
    const couponDeps = (overrides: Record<string, any> = {}) =>
      buildDeps({
        liveCode: { state: 'lf-package', welcomeCard: couponCard },
        ...overrides,
      });

    it('删好友重加（welcomeStatus 已清但保留 welcomeCouponToken）→ 不再发券、不覆盖 metadata', async () => {
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeCouponToken: 'old-tok',
          welcomeCouponId: 'old-cpn',
          welcomeCouponTemplateId: 'tpl1',
          welcomeBenefitStatus: 'ISSUED',
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
      });
      expect(result).toBeNull();
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
      expect(deps.prisma.coupon.findFirst).not.toHaveBeenCalled();
      expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
      expect(deps.prisma.contact.update).not.toHaveBeenCalled();
      expect(deps.meta.welcomeCouponToken).toBe('old-tok');
      expect(deps.meta.welcomeCouponId).toBe('old-cpn');
    });

    it('FAILED 重试（metadata 已标记 ISSUED）→ 不再发第二张券', async () => {
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeStatus: 'FAILED',
          welcomeBenefitStatus: 'ISSUED',
          welcomeCouponToken: 'tok-first',
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
      });
      expect(result).toBeNull();
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
      expect(deps.prisma.contact.update).not.toHaveBeenCalled();
      expect(deps.meta.welcomeCouponToken).toBe('tok-first');
    });

    it('metadata 缺失欢迎券痕迹但 DB 已有欢迎来源券 → 兜底判定已发，不再建券', async () => {
      const deps = couponDeps({
        meta: { liveCodeId: 'lc1' },
        couponFindFirst: { id: 'existing-cpn' },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
      });
      expect(deps.prisma.coupon.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            contactId: 'c1',
            OR: [
              { issuedByMemberUserid: { startsWith: 'welcome_default:' } },
              { issuedByMemberUserid: { startsWith: 'livecode:' } },
            ],
          }),
        }),
      );
      expect(result).toBeNull();
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
      expect(deps.prisma.contact.update).not.toHaveBeenCalled();
    });

    it('从未发过的新 Contact → 正常发券', async () => {
      stubFetch();
      const deps = couponDeps({ meta: { liveCodeId: 'lc1' } });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c-new',
        meta: deps.meta,
      });
      expect(deps.prisma.coupon.findFirst).toHaveBeenCalledTimes(1);
      expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(1);
      expect(result?.kind).toBe('COUPON');
      expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
    });

    it('不同 Contact 各自正常发券（幂等按 Contact 隔离）', async () => {
      stubFetch();
      let seq = 0;
      const deps = couponDeps({
        meta: { liveCodeId: 'lc1' },
        couponCreate: vi.fn().mockImplementation(async () => {
          seq += 1;
          return { id: `cpn${seq}`, token: `tok${seq}` };
        }),
      });
      const service = createService(deps);
      const metaA: Record<string, any> = { liveCodeId: 'lc1' };
      const metaB: Record<string, any> = { liveCodeId: 'lc1' };
      const resultA = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c-a',
        meta: metaA,
      });
      const resultB = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c-b',
        meta: metaB,
      });
      expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(2);
      expect(resultA?.kind).toBe('COUPON');
      expect(resultB?.kind).toBe('COUPON');
      expect(metaA.welcomeCouponToken).toBe('tok1');
      expect(metaB.welcomeCouponToken).toBe('tok2');
    });

    it('同进程并发（同一 Contact 并发进入）→ 仅发一张券，另一路降级纯文本', async () => {
      stubFetch();
      let resolveCreate!: (v: any) => void;
      const couponCreate = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          }),
      );
      const deps = couponDeps({
        meta: { liveCodeId: 'lc1' },
        couponCreate,
      });
      const service = createService(deps);
      const p1 = service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: { liveCodeId: 'lc1' },
      });
      await vi.waitFor(() => expect(couponCreate).toHaveBeenCalledTimes(1));
      const second = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: { liveCodeId: 'lc1' },
      });
      expect(second).toBeNull();
      resolveCreate({ id: 'cpn1', token: 'tok123' });
      const first = await p1;
      expect(first?.kind).toBe('COUPON');
      expect(couponCreate).toHaveBeenCalledTimes(1);
    });
  });
});
