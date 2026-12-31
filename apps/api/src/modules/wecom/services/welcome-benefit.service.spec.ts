import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WELCOME_SCENE_TEMPLATES_KEY } from '@meiliclub/shared';
import {
  WELCOME_DEFAULT_CARD_KEY,
  WELCOME_SKIN_COVER_URL_KEY,
  truncateUtf8Bytes,
  WelcomeBenefitService,
} from './welcome-benefit.service';

const ACTIVE_TEMPLATE = {
  id: 'tpl1',
  name: '焕新礼遇',
  kind: 'REDEEM',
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
    welcomeGiftPack: {
      findFirst: vi
        .fn()
        .mockResolvedValue('welcomeGiftPack' in overrides ? overrides.welcomeGiftPack : null),
    },
    coupon: {
      count: vi.fn().mockResolvedValue(overrides.issuedCount ?? 0),
      findFirst: vi.fn().mockResolvedValue(overrides.couponFindFirst ?? null),
      findUnique: vi.fn().mockResolvedValue(overrides.couponFindUnique ?? null),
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

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const HTML_BYTES = new TextEncoder().encode('<!DOCTYPE html><html>spa fallback</html>');
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

/** 造一个 fetch Response 形状（封面上传只有 ok/status/headers/arrayBuffer 被用到） */
function makeCoverResp(
  opts: {
    ok?: boolean;
    status?: number;
    contentType?: string;
    bytes?: Uint8Array;
  } = {},
) {
  const { ok = true, status = ok ? 200 : 404, contentType = 'image/png', bytes = PNG_BYTES } = opts;
  return {
    ok,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  };
}

/** stub 全局 fetch（封面图拉取） */
function stubFetch(ok = true) {
  const fetchMock = vi.fn().mockResolvedValue(makeCoverResp({ ok }));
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
      product: {
        name: '焕能精华',
        slug: 'renew-serum',
        coverImage: 'images/p.jpg',
        status: 'ACTIVE',
      },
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
    expect(result?.card?.page).toBe('pages/product/detail.html?slug=renew-serum');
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
      product: { name: longName, slug: 'long-name', coverImage: null, status: 'ACTIVE' },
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
      product: {
        name: '身体乳',
        slug: 'body-lotion',
        coverImage: 'images/b.jpg',
        status: 'ACTIVE',
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.card?.page).toBe('pages/product/detail.html?slug=body-lotion');
  });

  it('PRODUCT 商品下架 → SKIPPED「欢迎商品不存在或已下架」降级纯文本', async () => {
    const deps = buildDeps({
      liveCode: {
        state: 'lf',
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      product: {
        name: '焕能精华',
        slug: 'renew-serum',
        coverImage: 'images/p.jpg',
        status: 'DRAFT',
      },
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

  it('券卡素材上传失败 → 不发券、不占额度、不写 ISSUED，metadata 记 SKIPPED 可重试', async () => {
    stubFetch(false);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'COUPON', productName: '润透保湿套组', card: null });
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.meta.welcomeBenefitStatus).toBe('SKIPPED');
    expect(deps.meta.welcomeBenefitSkipReason).toContain('素材构建失败');
    expect(deps.meta.welcomeCouponToken).toBeUndefined();
  });

  it('券卡素材失败后重试（同 Contact）→ 可成功发券出卡，且只发一张券', async () => {
    // 第一次素材拉取失败（封面与默认封面都不可用），重试时恢复正常
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeCoverResp({ ok: false }))
      .mockResolvedValueOnce(makeCoverResp({ ok: false }))
      .mockResolvedValueOnce(makeCoverResp({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
    });
    const service = createService(deps);
    const failed = await service.issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(failed?.card).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();

    // 下次删好友重加/企微重试回调重新进入（welcomeStatus 已清，welcomeCoupon* 未写入）
    const retried = await service.issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(retried?.kind).toBe('COUPON');
    expect(retried?.card?.page).toContain('token=tok123');
    expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(1);
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(deps.meta.welcomeBenefitCardAt).toBeTruthy();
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

  describe('欢迎语场景模板（卡片解析 + 券幂等按场景隔离）', () => {
    const SCENE_GIFT_TEMPLATES = JSON.stringify({
      EMPLOYEE_ONLINE: {
        text: '线上文案',
        card: { kind: 'WELCOME_GIFT', welcomeGiftPackId: 'pack-online' },
      },
      DIRECT_CARD: {
        text: '线下文案',
        card: { kind: 'WELCOME_GIFT', welcomeGiftPackId: 'pack-offline' },
      },
    });

    it('线上/线下 WELCOME_GIFT 分别解析到各自 welcomeGiftPackId', async () => {
      stubFetch();
      const packRow = (id: string) => ({
        id,
        title: `礼包-${id}`,
        coverImage: 'images/wg.jpg',
        status: 'ACTIVE',
        startAt: null,
        endAt: null,
      });
      const deps = buildDeps({
        meta: {},
        settings: { [WELCOME_SCENE_TEMPLATES_KEY]: SCENE_GIFT_TEMPLATES },
      });
      deps.prisma.welcomeGiftPack.findFirst.mockImplementation(async (args: any) => {
        const packId = args?.where?.id;
        return packId ? packRow(packId) : null;
      });
      const service = createService(deps);
      const online = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: { welcomeScene: 'EMPLOYEE_ONLINE' },
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(online?.kind).toBe('WELCOME_GIFT');
      expect(online?.card?.page).toBe(
        'pages/welcome-gift/index.html?source=welcome&packId=pack-online',
      );
      const offline = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c2',
        meta: {},
        scene: 'DIRECT_CARD',
      });
      expect(offline?.kind).toBe('WELCOME_GIFT');
      expect(offline?.card?.page).toBe(
        'pages/welcome-gift/index.html?source=welcome&packId=pack-offline',
      );
    });

    it('场景未指定 pack 仍走默认逻辑（自动跟随当前启用礼包）', async () => {
      stubFetch();
      const deps = buildDeps({
        meta: {},
        settings: {
          [WELCOME_SCENE_TEMPLATES_KEY]: JSON.stringify({
            EMPLOYEE_ONLINE: { card: { kind: 'WELCOME_GIFT' } },
          }),
        },
        welcomeGiftPack: {
          id: 'pack-auto',
          title: '自动礼包',
          coverImage: 'images/wg.jpg',
          status: 'ACTIVE',
          startAt: null,
          endAt: null,
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: {},
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(result?.kind).toBe('WELCOME_GIFT');
      expect(result?.card?.page).toBe('pages/welcome-gift/index.html?source=welcome');
    });

    it('场景只配文案（card=null）→ 卡回落全局默认', async () => {
      stubFetch();
      const deps = buildDeps({
        meta: {},
        settings: {
          [WELCOME_SCENE_TEMPLATES_KEY]: JSON.stringify({
            DIRECT_CARD: { text: '线下文案', card: null },
          }),
          [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON,
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: {},
        scene: 'DIRECT_CARD',
      });
      expect(result?.kind).toBe('COUPON');
      expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(1);
    });

    it('场景模板 card 优先于全局默认；LiveCode.welcomeCard 仍最高优先', async () => {
      stubFetch();
      const sceneTpl = JSON.stringify({
        EMPLOYEE_ONLINE: { card: { kind: 'PRODUCT', productId: 'p-scene' } },
      });
      // 场景卡覆盖全局卡
      const sceneDeps = buildDeps({
        meta: { liveCodeId: 'lc1' },
        liveCode: { state: 'emp_x', welcomeCard: null },
        settings: {
          [WELCOME_SCENE_TEMPLATES_KEY]: sceneTpl,
          [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON,
        },
        product: {
          name: '场景商品',
          slug: 'scene-product',
          coverImage: 'images/p.jpg',
          status: 'ACTIVE',
        },
      });
      const sceneResult = await createService(sceneDeps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: sceneDeps.meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(sceneResult?.kind).toBe('PRODUCT');
      expect(sceneResult?.card?.page).toBe('pages/product/detail.html?slug=scene-product');
      expect(sceneDeps.prisma.coupon.create).not.toHaveBeenCalled();

      // 活码显式覆盖优先于场景卡
      const overrideDeps = buildDeps({
        meta: { liveCodeId: 'lc1' },
        liveCode: {
          state: 'emp_x',
          welcomeCard: { kind: 'PRODUCT', productId: 'p-livecode' },
        },
        settings: {
          [WELCOME_SCENE_TEMPLATES_KEY]: sceneTpl,
          [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON,
        },
        product: {
          name: '活码商品',
          slug: 'livecode-product',
          coverImage: 'images/p.jpg',
          status: 'ACTIVE',
        },
      });
      const overrideResult = await createService(overrideDeps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: overrideDeps.meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(overrideResult?.card?.page).toBe('pages/product/detail.html?slug=livecode-product');
    });

    it('DEFAULT / 未配场景模板 → 与现状一致（全局默认）', async () => {
      stubFetch();
      const deps = buildDeps({
        meta: {},
        settings: {
          [WELCOME_SCENE_TEMPLATES_KEY]: SCENE_GIFT_TEMPLATES,
          [WELCOME_DEFAULT_CARD_KEY]: GLOBAL_COUPON,
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: {},
        scene: 'DEFAULT',
      });
      expect(result?.kind).toBe('COUPON');
    });

    const couponSceneTemplates = JSON.stringify({
      EMPLOYEE_ONLINE: { card: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
      DIRECT_CARD: { card: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
    });

    it('同场景重复不重发券', async () => {
      stubFetch();
      const deps = buildDeps({
        meta: {},
        settings: { [WELCOME_SCENE_TEMPLATES_KEY]: couponSceneTemplates },
      });
      const service = createService(deps);
      const meta: Record<string, any> = {};
      const first = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(first?.kind).toBe('COUPON');
      const second = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(second).toBeNull();
      expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(1);
      expect(meta.welcomeSceneCoupons.EMPLOYEE_ONLINE.token).toBe('tok123');
    });

    it('EMPLOYEE_ONLINE 已发券后 DIRECT_CARD 可再发一张（场景隔离）', async () => {
      stubFetch();
      let seq = 0;
      const deps = buildDeps({
        meta: {},
        settings: { [WELCOME_SCENE_TEMPLATES_KEY]: couponSceneTemplates },
        couponCreate: vi.fn().mockImplementation(async () => {
          seq += 1;
          return { id: `cpn${seq}`, token: `tok${seq}` };
        }),
      });
      const service = createService(deps);
      const meta: Record<string, any> = {};
      const online = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      const direct = await service.issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta,
        scene: 'DIRECT_CARD',
      });
      expect(online?.kind).toBe('COUPON');
      expect(direct?.kind).toBe('COUPON');
      expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(2);
      expect(meta.welcomeSceneCoupons.EMPLOYEE_ONLINE.token).toBe('tok1');
      expect(meta.welcomeSceneCoupons.DIRECT_CARD.token).toBe('tok2');
      expect(deps.prisma.coupon.create.mock.calls[0][0].data.issuedByMemberUserid).toContain(
        'welcome_scene:EMPLOYEE_ONLINE:',
      );
      expect(deps.prisma.coupon.create.mock.calls[1][0].data.issuedByMemberUserid).toContain(
        'welcome_scene:DIRECT_CARD:',
      );
    });

    it('旧记录不含 scene（顶层 welcomeCouponToken/cardAt）→ 兼容视为已发，老客不重发', async () => {
      stubFetch();
      const deps = buildDeps({
        meta: {
          welcomeCouponToken: 'old-tok',
          welcomeCouponId: 'old-cpn',
          welcomeBenefitStatus: 'ISSUED',
          welcomeBenefitCardAt: '2026-01-01T00:00:00.000Z',
        },
        settings: { [WELCOME_SCENE_TEMPLATES_KEY]: couponSceneTemplates },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(result).toBeNull();
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    });

    it('新场景 DB 兜底查询按本场景前缀匹配（且不匹配其他场景券）', async () => {
      const deps = buildDeps({
        meta: {},
        settings: { [WELCOME_SCENE_TEMPLATES_KEY]: couponSceneTemplates },
        couponFindFirst: { id: 'existing-scene-cpn' },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
        scene: 'EMPLOYEE_ONLINE',
      });
      expect(result).toBeNull();
      const where = deps.prisma.coupon.findFirst.mock.calls[0][0].where;
      expect(where.contactId).toBe('c1');
      const serialized = JSON.stringify(where.OR);
      expect(serialized).toContain('welcome_scene:EMPLOYEE_ONLINE:');
      expect(serialized).not.toContain('welcome_scene:DIRECT_CARD:');
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    });
  });

  describe('欢迎券幂等（同一 Contact 终身只发一张）', () => {
    const couponCard = { kind: 'COUPON', couponTemplateId: 'tpl1' } as const;
    const couponDeps = (overrides: Record<string, any> = {}) =>
      buildDeps({
        liveCode: { state: 'lf-package', welcomeCard: couponCard },
        ...overrides,
      });

    it('删好友重加（已成功出过卡，保留 welcomeCouponToken + welcomeBenefitCardAt）→ 不再发券、不再重出卡、不覆盖 metadata', async () => {
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeCouponToken: 'old-tok',
          welcomeCouponId: 'old-cpn',
          welcomeCouponTemplateId: 'tpl1',
          welcomeBenefitStatus: 'ISSUED',
          welcomeBenefitCardAt: '2026-01-01T00:00:00.000Z',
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
      expect(deps.prisma.coupon.findUnique).not.toHaveBeenCalled();
      expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
      expect(deps.prisma.contact.update).not.toHaveBeenCalled();
      expect(deps.meta.welcomeCouponToken).toBe('old-tok');
      expect(deps.meta.welcomeCouponId).toBe('old-cpn');
    });

    it('FAILED 重试（metadata 已标记 ISSUED 但从未出过卡）→ 复用原 token 重新出卡，不重复发券', async () => {
      stubFetch();
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeStatus: 'FAILED',
          welcomeBenefitStatus: 'ISSUED',
          welcomeCouponToken: 'tok-first',
        },
        couponFindUnique: {
          id: 'cpn-first',
          token: 'tok-first',
          templateId: 'tpl1',
          status: 'ISSUED',
          expireAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
      });
      expect(result?.kind).toBe('COUPON');
      expect(result?.card?.page).toBe('pages/coupon/redeem.html?token=tok-first');
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
      expect(deps.prisma.coupon.findFirst).not.toHaveBeenCalled();
      expect(deps.prisma.coupon.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { token: 'tok-first' } }),
      );
      expect(deps.prisma.contact.update).toHaveBeenCalledTimes(1);
      expect(deps.meta.welcomeCouponToken).toBe('tok-first');
      expect(deps.meta.welcomeBenefitCardAt).toBeTruthy();
    });

    it('旧版失败残留（ISSUED + token 无 cardAt）重试出卡时素材仍失败 → 不重复发券、不写 cardAt（下次可再试）', async () => {
      stubFetch(false);
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeBenefitStatus: 'ISSUED',
          welcomeCouponToken: 'tok-first',
        },
        couponFindUnique: {
          id: 'cpn-first',
          token: 'tok-first',
          templateId: 'tpl1',
          status: 'ISSUED',
          expireAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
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
      expect(deps.meta.welcomeBenefitCardAt).toBeUndefined();
    });

    it('旧版残留 token 对应的券已使用/过期 → 不再出卡，不重复发券', async () => {
      const deps = couponDeps({
        meta: {
          liveCodeId: 'lc1',
          welcomeBenefitStatus: 'ISSUED',
          welcomeCouponToken: 'tok-first',
        },
        couponFindUnique: {
          id: 'cpn-first',
          token: 'tok-first',
          templateId: 'tpl1',
          status: 'REDEEMED',
          expireAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
      const result = await createService(deps).issueForContact({
        corpId: 'corp',
        contactId: 'c1',
        meta: deps.meta,
      });
      expect(result).toBeNull();
      expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
      expect(deps.prisma.couponTemplate.findUnique).not.toHaveBeenCalled();
      expect(deps.prisma.contact.update).not.toHaveBeenCalled();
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

describe('WelcomeBenefitService 封面魔数校验与默认封面回落', () => {
  const couponCard = { kind: 'COUPON', couponTemplateId: 'tpl1' } as const;
  const DEFAULT_COVER_URL = 'https://api.x.com/images/default-card-cover.png';

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('① 封面为合法 JPEG → 按真实字节上传并返回卡', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeCoverResp({ contentType: 'image/jpeg', bytes: JPEG_BYTES }));
    vi.stubGlobal('fetch', fetchMock);
    const uploadTempImage = vi.fn().mockResolvedValue({ media_id: 'MEDIA' });
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: couponCard },
      uploadTempImage,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card?.picMediaId).toBe('MEDIA');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/x.jpg');
    expect(uploadTempImage).toHaveBeenCalledTimes(1);
    const uploaded = uploadTempImage.mock.calls[0][1] as Buffer;
    expect(Array.from(uploaded.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it.each([
    ['HTML 反代兜底页', 'text/html', HTML_BYTES],
    ['webp 源图', 'image/webp', WEBP_BYTES],
  ])('② 封面响应是 %s → 自动回落默认封面成功出卡', async (_name, contentType, bytes) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeCoverResp({ contentType, bytes }))
      .mockResolvedValueOnce(makeCoverResp({ contentType: 'image/png', bytes: PNG_BYTES }));
    vi.stubGlobal('fetch', fetchMock);
    const uploadTempImage = vi.fn().mockResolvedValue({ media_id: 'MEDIA' });
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: couponCard },
      uploadTempImage,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/x.jpg');
    expect(fetchMock.mock.calls[1][0]).toBe(DEFAULT_COVER_URL);
    expect(result?.kind).toBe('COUPON');
    expect(result?.card?.picMediaId).toBe('MEDIA');
    const uploaded = uploadTempImage.mock.calls[0][1] as Buffer;
    expect(Array.from(uploaded.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('③ 默认封面本身也非法 → 降级纯文本且 warn 日志带 coverUrl/content-type/字节数（不重复兜底）', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeCoverResp({ contentType: 'text/html', bytes: HTML_BYTES }));
    vi.stubGlobal('fetch', fetchMock);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'SKIN' } },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(DEFAULT_COVER_URL);
    expect(deps.wecomApi.uploadTempImage).not.toHaveBeenCalled();
    const warnText = warnSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(warnText).toContain(DEFAULT_COVER_URL);
    expect(warnText).toContain('text/html');
    expect(warnText).toContain(`bytes=${HTML_BYTES.length}`);
    expect(warnText).toContain('status=200');
  });

  it('④ 有 coverImage 但非图片 → 回落默认封面成功出卡（PRODUCT 卡）', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeCoverResp({ ok: false, status: 404, contentType: 'text/html', bytes: HTML_BYTES }),
      )
      .mockResolvedValueOnce(makeCoverResp({ contentType: 'image/png', bytes: PNG_BYTES }));
    vi.stubGlobal('fetch', fetchMock);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'PRODUCT', productId: 'p1' } },
      product: {
        name: '焕能精华',
        slug: 'renew-serum',
        coverImage: 'images/p.jpg',
        status: 'ACTIVE',
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/p.jpg');
    expect(fetchMock.mock.calls[1][0]).toBe(DEFAULT_COVER_URL);
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.card?.picMediaId).toBe('MEDIA');
  });
});

describe('WelcomeBenefitService（WELCOME_GIFT 独立新人礼卡与旧 COUPON 护栏）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('WELCOME_GIFT 卡型：不现场建券，命中活跃新人礼后直发 pages/welcome-gift/index.html 并缓存 media_id', async () => {
    stubFetch(true);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'WELCOME_GIFT', welcomeGiftPackId: 'pack-1' } },
    });
    const packRow = {
      id: 'pack-1',
      title: '新人专属礼遇',
      coverImage: 'images/wg.jpg',
      status: 'ACTIVE',
      startAt: null,
      endAt: null,
    };
    (deps.prisma as any).welcomeGiftPack = {
      findUnique: vi.fn().mockResolvedValue(packRow),
      findFirst: vi.fn().mockResolvedValue(packRow),
    };
    const redisStore = new Map<string, string>();
    const redis = {
      get: vi.fn(async (k: string) => redisStore.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        redisStore.set(k, v);
      }),
    };

    const service = new WelcomeBenefitService(
      deps.prisma as any,
      deps.settings as any,
      deps.wecomApi as any,
      redis as any,
    );

    const first = await service.issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(first?.kind).toBe('WELCOME_GIFT');
    expect(first?.card?.page).toBe('pages/welcome-gift/index.html?source=welcome&packId=pack-1');
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.wecomApi.uploadTempImage).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledTimes(1);

    // 第二次复用 Redis 缓存的 media_id，不再重复上传临时素材
    const second = await service.issueForContact({
      corpId: 'corp',
      contactId: 'c2',
      meta: { liveCodeId: 'lc1' },
    });
    expect(second?.kind).toBe('WELCOME_GIFT');
    expect(second?.card?.picMediaId).toBe('MEDIA');
    expect(deps.wecomApi.uploadTempImage).toHaveBeenCalledTimes(1);
  });

  it('旧 COUPON 卡型：拦截非 REDEEM 模板（如 MALL_DISCOUNT / STORE_VISIT），不发错链', async () => {
    stubFetch(true);
    const deps = buildDeps({
      liveCode: { state: 'lf', welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl-mall' } },
      template: { ...ACTIVE_TEMPLATE, id: 'tpl-mall', kind: 'MALL_DISCOUNT' },
    });

    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });
});
