import { afterEach, describe, expect, it, vi } from 'vitest';
import { WelcomeBenefitService } from './welcome-benefit.service';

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
      findUnique: vi
        .fn()
        .mockResolvedValue(
          overrides.liveCode ?? { state: 'lf-package', welcomeStrategyId: 'strat1' },
        ),
    },
    marketingStrategy: {
      // 显式传 null = 策略停用/未配置；?? 会把 null 换回默认值，必须按键存在性判断
      findFirst: vi
        .fn()
        .mockResolvedValue('strategy' in overrides ? overrides.strategy : COUPON_STRATEGY),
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
    get: vi.fn(
      (key: string) =>
        overrides.settings?.[key] ?? { MINIAPP_APPID: 'wx123', WX_WORK_SIDEBAR_SECRET: 'sec' }[key],
    ),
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
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok, arrayBuffer: async () => new ArrayBuffer(8) }),
  );
}

describe('WelcomeBenefitService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('活码绑定 + 策略启用 → 发券，来源标记 livecode:{state}', async () => {
    stubFetch();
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
    expect(result?.card?.page).toContain('token=tok123');
    expect(result?.card?.picMediaId).toBe('MEDIA');
  });

  it('无活码归因（直加）+ 全局默认策略启用 → 发券，来源标记 welcome_default:{企微userid}', async () => {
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
    expect(result?.couponToken).toBe('tok123');
  });

  it('无活码归因 + 未配置全局默认策略 → SKIPPED「未配置全局默认欢迎福利策略」', async () => {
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

  it('活码未绑券 → null（常态静默，不产 SKIPPED 记录）', async () => {
    const deps = buildDeps({ liveCode: { state: 'kf', welcomeStrategyId: null } });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result).toBeNull();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('策略停用 → SKIPPED', async () => {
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

  it('封面/素材上传失败 → 券照发，卡片降级 null（纯文本欢迎语）', async () => {
    stubFetch(false);
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
    });
    expect(result?.couponToken).toBe('tok123');
    expect(result?.card).toBeNull();
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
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
    expect(result?.couponToken).toBe('tok456');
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
