import { describe, expect, it, vi } from 'vitest';
import { MarketingEngineService } from './marketing-engine.service';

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
    marketingStrategy: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          'welcomeDefault' in overrides ? overrides.welcomeDefault : { id: 'wd1' },
        ),
    },
    marketingRun: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 'r1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    couponTemplate: { findFirst: vi.fn().mockResolvedValue({ id: 'tpl1' }) },
  };
  const settings = { get: vi.fn(() => 'true') };
  const pointsService = {};
  const strategyService = {
    listEnabledByEventType: vi.fn().mockResolvedValue(overrides.strategies ?? [COUPON_STRATEGY]),
  };
  const decisionService = {
    decide: vi.fn().mockResolvedValue({ output: { shouldGrant: true, reason: '命中' } }),
  };
  return { prisma, settings, pointsService, strategyService, decisionService };
}

describe('MarketingEngineService 加好友 × 券策略竞合防线', () => {
  it('全局默认欢迎福利启用 → friend_added 券建议落 SKIPPED（防双份券），不进决策', async () => {
    const deps = buildDeps();
    const svc = new MarketingEngineService(
      deps.prisma as any,
      deps.settings as any,
      deps.pointsService as any,
      deps.strategyService as any,
      deps.decisionService as any,
    );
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

  it('全局默认不存在 → 正常建 run 进决策（建议行照常产出）', async () => {
    const deps = buildDeps({ welcomeDefault: null });
    const svc = new MarketingEngineService(
      deps.prisma as any,
      deps.settings as any,
      deps.pointsService as any,
      deps.strategyService as any,
      deps.decisionService as any,
    );
    await svc.onEventReceived(EVENT);
    expect(deps.decisionService.decide).toHaveBeenCalledTimes(1);
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUGGESTED' }),
      }),
    );
  });

  it('非加好友事件不受竞合防线影响（同一券策略在其他事件照常决策）', async () => {
    const deps = buildDeps();
    const svc = new MarketingEngineService(
      deps.prisma as any,
      deps.settings as any,
      deps.pointsService as any,
      deps.strategyService as any,
      deps.decisionService as any,
    );
    await svc.onEventReceived({ ...EVENT, type: 'trade.order_paid' } as any);
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.decisionService.decide).toHaveBeenCalledTimes(1);
  });
});
