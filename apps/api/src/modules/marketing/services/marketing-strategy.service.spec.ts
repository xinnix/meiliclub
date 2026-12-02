import { describe, expect, it, vi } from 'vitest';
import { MarketingStrategyService } from './marketing-strategy.service';

describe('MarketingStrategyService.listEnabledByEventType', () => {
  it('只查 ENABLED 且排除被活码绑定与全局默认欢迎福利的策略（由欢迎流程执行，防双发）', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const svc = new MarketingStrategyService({
      marketingStrategy: { findMany },
    } as any);
    await svc.listEnabledByEventType('lifecycle.friend_added');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'ENABLED',
          deletedAt: null,
          triggerEventType: 'lifecycle.friend_added',
          welcomeLiveCodes: { none: {} },
          isWelcomeDefault: false,
        }),
      }),
    );
  });
});
