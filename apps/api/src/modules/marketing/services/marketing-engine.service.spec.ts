import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { MarketingEngineService } from './marketing-engine.service';
import { WELCOME_DEFAULT_CARD_KEY } from '../../wecom/services/welcome-benefit.service';
import { WELCOME_SCENE_TEMPLATES_KEY } from '@meiliclub/shared';

const EVENT = { id: 'evt1', type: 'lifecycle.friend_added', contactId: 'c1', userId: null } as any;

const COUPON_STRATEGY = {
  id: 's1',
  name: '加好友券策略',
  action: 'SUGGEST_COUPON',
  subjectType: 'CONTACT',
  decisionMode: 'RULE',
  triggerEventType: 'lifecycle.friend_added',
  frequencyCap: null,
} as any;

function buildDeps(overrides: Record<string, any> = {}) {
  const prisma = {
    liveCode: {
      findMany: vi
        .fn()
        .mockResolvedValue('welcomeLiveCodes' in overrides ? overrides.welcomeLiveCodes : []),
    },
    marketingRun: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 'r1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    couponTemplate: { findFirst: vi.fn().mockResolvedValue({ id: 'tpl1' }) },
    contact: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const settings = {
    get: vi.fn((key: string) => {
      if (key === WELCOME_DEFAULT_CARD_KEY) {
        return 'welcomeDefaultCard' in overrides
          ? overrides.welcomeDefaultCard
          : JSON.stringify({ kind: 'COUPON', couponTemplateId: 'tpl1' });
      }
      if (key === WELCOME_SCENE_TEMPLATES_KEY) {
        return overrides.welcomeSceneTemplates;
      }
      return 'true';
    }),
  };
  const pointsService = { earn: vi.fn() };
  const strategyService = {
    listEnabledByEventType: vi.fn().mockResolvedValue(overrides.strategies ?? [COUPON_STRATEGY]),
  };
  const decisionService = {
    decide: vi.fn().mockResolvedValue({ output: { shouldGrant: true, reason: '命中' } }),
  };
  const grantNotify = { notifyGrant: vi.fn().mockResolvedValue(undefined) };
  return { prisma, settings, pointsService, strategyService, decisionService, grantNotify };
}

function buildEngine(deps: ReturnType<typeof buildDeps>) {
  return new MarketingEngineService(
    deps.prisma as any,
    deps.settings as any,
    deps.pointsService as any,
    deps.strategyService as any,
    deps.decisionService as any,
    deps.grantNotify as any,
  );
}

describe('MarketingEngineService 加好友 × 券策略竞合防线', () => {
  it('全局默认券卡启用 → friend_added 券建议落 SKIPPED（防双份券），不进决策', async () => {
    const deps = buildDeps();
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          strategyId: 's1',
          status: 'SKIPPED',
          decision: expect.objectContaining({
            skipReason: '全局默认欢迎福利启用中，引擎建议停发防双份券',
          }),
        }),
      }),
    );
  });

  it('启用活码覆盖券卡 → friend_added 券建议同样落 SKIPPED', async () => {
    const deps = buildDeps({
      welcomeDefaultCard: null,
      welcomeLiveCodes: [{ welcomeCard: { kind: 'COUPON', couponTemplateId: 'tpl1' } }],
    });
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED' }),
      }),
    );
  });

  it('场景模板配了券/新人礼卡 → 同样视为存在欢迎券路径（friend_added 券建议落 SKIPPED）', async () => {
    const deps = buildDeps({
      welcomeDefaultCard: null,
      welcomeSceneTemplates: JSON.stringify({
        EMPLOYEE_ONLINE: { card: { kind: 'COUPON', couponTemplateId: 'tpl1' } },
      }),
    });
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED' }),
      }),
    );
  });

  it('全局默认与活码均无券卡路径 → 正常建 run 进决策（建议行照常产出）', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.decisionService.decide).toHaveBeenCalledTimes(1);
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUGGESTED' }),
      }),
    );
  });

  it('重放双投递撞 (strategy_id,event_id) 唯一约束（P2002）→ 幂等跳过，不抛错不记 WARN', async () => {
    const deps = buildDeps();
    deps.prisma.marketingRun.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const svc = buildEngine(deps);
    const logger = { warn: vi.fn(), debug: vi.fn(), log: vi.fn(), error: vi.fn() };
    (svc as any).logger = logger;

    await expect(svc.onEventReceived(EVENT)).resolves.toBeUndefined();

    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalled();
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
  });

  it('非加好友事件不受竞合防线影响（同一券策略在其他事件照常决策）', async () => {
    const deps = buildDeps();
    const svc = buildEngine(deps);
    await svc.onEventReceived({ ...EVENT, type: 'trade.order_paid' } as any);
    expect(deps.prisma.liveCode.findMany).not.toHaveBeenCalled();
    expect(deps.decisionService.decide).toHaveBeenCalledTimes(1);
  });
});

describe('MarketingEngineService GRANT_COUPON 不领不入账（item 35）', () => {
  const GRANT_STRATEGY = {
    ...COUPON_STRATEGY,
    action: 'GRANT_COUPON',
    couponTemplateId: 'tpl1',
  } as any;

  function buildGrantDeps(overrides: Record<string, any> = {}) {
    const deps = buildDeps({ strategies: [GRANT_STRATEGY], ...overrides });
    deps.prisma.couponTemplate.findFirst.mockResolvedValue({
      id: 'tpl1',
      name: '新人礼券',
      validDays: 30,
      totalCount: null,
      product: { coverImage: 'images/x.png' },
    });
    const tx = {
      coupon: { create: vi.fn().mockResolvedValue({ id: 'cpn1', token: 'tok123' }) },
      couponGrant: { create: vi.fn().mockResolvedValue({ id: 'g1' }) },
    };
    (deps.prisma as any).$transaction = vi.fn(async (fn: any) => fn(tx));
    return { ...deps, tx };
  }

  it('券实例 userId=null（不直归属）+ 发放单创建 + run EXECUTED grantRef=coupon.id', async () => {
    const deps = buildGrantDeps();
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.tx.coupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        templateId: 'tpl1',
        userId: null,
        issuedVia: 'MARKETING',
      }),
      select: { id: true, token: true },
    });
    expect(deps.tx.couponGrant.create).toHaveBeenCalledTimes(1);
    expect(deps.tx.couponGrant.create).toHaveBeenCalledWith({
      data: { couponId: 'cpn1', ownerUserId: 'c1', sourceChannel: 'MARKETING' },
      select: { id: true },
    });
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED', grantRef: 'cpn1' }),
      }),
    );
  });

  it('发放后触发站外通知（带发放单/券 token/券名/封面/有效期）', async () => {
    const deps = buildGrantDeps();
    const svc = buildEngine(deps);
    await svc.onEventReceived(EVENT);
    expect(deps.grantNotify.notifyGrant).toHaveBeenCalledWith({
      grantId: 'g1',
      userId: 'c1',
      couponToken: 'tok123',
      templateName: '新人礼券',
      coverImage: 'images/x.png',
      expireAt: expect.any(Date),
    });
  });

  it('通知失败降级不影响发放：run 仍 EXECUTED、不炸监听器', async () => {
    const deps = buildGrantDeps();
    deps.grantNotify.notifyGrant.mockRejectedValue(new Error('kf down'));
    const svc = buildEngine(deps);
    await expect(svc.onEventReceived(EVENT)).resolves.toBeUndefined();
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED' }),
      }),
    );
  });
});

describe('MarketingEngineService GRANT_POINTS 积分到账通知单（二期 item 43）', () => {
  const POINTS_STRATEGY = {
    ...COUPON_STRATEGY,
    action: 'GRANT_POINTS',
    grantPointsAmount: 100,
    subjectType: 'USER',
  } as any;
  const USER_EVENT = {
    id: 'evt1',
    type: 'lifecycle.friend_added',
    contactId: null,
    userId: 'u1',
  } as any;

  function buildPointsDeps() {
    const deps = buildDeps({ strategies: [POINTS_STRATEGY] });
    deps.pointsService.earn = vi.fn().mockResolvedValue({ id: 'led1', delta: 100 });
    const tx = { pointsNotice: { upsert: vi.fn().mockResolvedValue({}) } };
    (deps.prisma as any).$transaction = vi.fn(async (fn: any) => fn(tx));
    return { ...deps, tx };
  }

  it('earn 成功后同事务建通知单：ledgerId 幂等 upsert（同 run 重放不重建）+ run EXECUTED grantRef=ledger.id', async () => {
    const deps = buildPointsDeps();
    const svc = buildEngine(deps);
    await svc.onEventReceived(USER_EVENT);
    expect(deps.pointsService.earn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'u1',
        reasonCode: 'MARKETING_GRANT',
        idempotencyKey: 'MARKETING_GRANT:r1',
      }),
    );
    expect(deps.tx.pointsNotice.upsert).toHaveBeenCalledWith({
      where: { ledgerId: 'led1' },
      create: { ledgerId: 'led1', ownerUserId: 'u1' },
      update: {},
    });
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED', grantRef: 'led1' }),
      }),
    );
  });

  it('delta=0 误配置 → 入账照常但不建通知单（避免「+0 分」弹窗）', async () => {
    const deps = buildPointsDeps();
    deps.pointsService.earn = vi.fn().mockResolvedValue({ id: 'led2', delta: 0 });
    const svc = buildEngine(deps);
    await svc.onEventReceived(USER_EVENT);
    expect(deps.tx.pointsNotice.upsert).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED', grantRef: 'led2' }),
      }),
    );
  });
});

describe('MarketingEngineService CONTACT 主体 OneID 反查兜底（item 34 测肤送券桥）', () => {
  /** 测肤事件：小程序侧只带 userId，无 contactId */
  const SKIN_EVENT = {
    id: 'evt2',
    type: 'behavior.skin_test_completed',
    contactId: null,
    userId: 'u1',
  } as any;

  it('userId 有归并 Contact → 反查解析 contactId，建议行落 SUGGESTED', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c9' });
    await buildEngine(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.contact.findFirst).toHaveBeenCalledTimes(1);
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          strategyId: 's1',
          subjectType: 'CONTACT',
          subjectId: 'c9',
        }),
      }),
    );
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUGGESTED' }),
      }),
    );
  });

  it('userId 无归并 Contact → 保持跳过不报错（不建 run 不进决策）', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    deps.prisma.contact.findFirst.mockResolvedValue(null);
    await buildEngine(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.marketingRun.create).not.toHaveBeenCalled();
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
  });

  it('多 Contact 归并同一 userId → 查询按 lastActiveAt 最新且排除 ARCHIVED（取最新口径）', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c-new' });
    await buildEngine(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.contact.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u1', status: { not: 'ARCHIVED' } },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true },
    });
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subjectId: 'c-new' }),
      }),
    );
  });

  it('事件已带 contactId → 直接用不反查（OneID 1:1 仅空写，不覆盖已有解析）', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    await buildEngine(deps).onEventReceived(EVENT);
    expect(deps.prisma.contact.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subjectId: 'c1' }),
      }),
    );
  });

  it('事件无 userId 也无 contactId → 不触发反查，跳过', async () => {
    const deps = buildDeps({ welcomeDefaultCard: null });
    await buildEngine(deps).onEventReceived({ ...SKIN_EVENT, userId: null } as any);
    expect(deps.prisma.contact.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).not.toHaveBeenCalled();
  });
});
