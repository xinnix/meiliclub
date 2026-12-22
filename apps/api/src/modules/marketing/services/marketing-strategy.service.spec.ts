import { describe, expect, it, vi } from 'vitest';
import { MarketingStrategyService } from './marketing-strategy.service';

describe('MarketingStrategyService.listEnabledByEventType', () => {
  it('只查 ENABLED 且未删除的策略（纯事件驱动，欢迎福利已脱离策略）', async () => {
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
        }),
      }),
    );
  });
});
