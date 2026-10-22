import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventReplayService } from './event-replay.service';
import { EVENT_RECEIVED } from './event.service';

/**
 * 事件补扫（event.service.ts 头注释预留的「表 + 游标补扫」）：
 * - 冷启动回看 24h / 热游标回看 2s；按 occurredAt 升序批量重放 EVENT_RECEIVED
 * - 游标只在有新行时推进；Redis 不可用 / 拿不到锁 / 查询异常均静默跳过
 * - 消费侧幂等（dispatcher 的 (triggerId,eventId) 唯一索引 P2002 跳过）由
 *   agent-trigger-dispatcher.service.spec 覆盖，此处不重复
 */

function makeSweeper(overrides: Record<string, any> = {}) {
  const replayed: any[] = [];
  const prisma: any = {
    event: {
      findMany: vi.fn(async () => {
        if (overrides.rejectQuery) throw new Error('db down');
        return overrides.rows ?? [];
      }),
    },
  };
  const eventEmitter: any = {
    emit: vi.fn((_channel: string, event: any) => replayed.push(event)),
  };
  const store = new Map<string, string>(Object.entries(overrides.store ?? {}));
  const redis: any = {
    isAvailable: vi.fn(() => !overrides.redisDown),
    acquireLock: vi.fn(async () => (overrides.lockTaken ? null : 'lock_1')),
    releaseLock: vi.fn(async () => true),
    get: vi.fn(async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null)),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, JSON.stringify(value));
    }),
  };
  const sweeper = new EventReplayService(prisma, eventEmitter, redis);
  (sweeper as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { sweeper, prisma, eventEmitter, redis, replayed, store };
}

const CURSOR_KEY = 'event:replay:cursor';

describe('EventReplayService.sweep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('冷启动（无游标）→ 回看 24h，逐条重放并推进游标到最后一条 occurredAt', async () => {
    const rows = [
      { id: 'e1', occurredAt: new Date('2026-10-22T10:00:00Z') },
      { id: 'e2', occurredAt: new Date('2026-10-22T10:01:00Z') },
    ];
    const { sweeper, prisma, eventEmitter, replayed, store } = makeSweeper({ rows });
    const before = Date.now();

    await sweeper.sweep();

    const arg = prisma.event.findMany.mock.calls[0][0];
    const sweepFrom = arg.where.occurredAt.gte as Date;
    expect(sweepFrom.getTime()).toBeGreaterThanOrEqual(before - 24 * 60 * 60 * 1000 - 1000);
    expect(sweepFrom.getTime()).toBeLessThan(before - 24 * 60 * 60 * 1000 + 5000);
    expect(arg.orderBy).toEqual([{ occurredAt: 'asc' }, { id: 'asc' }]);
    expect(replayed).toHaveLength(2);
    expect(eventEmitter.emit).toHaveBeenCalledWith(EVENT_RECEIVED, rows[0]);
    expect(JSON.parse(store.get(CURSOR_KEY)!)).toEqual({ cursor: '2026-10-22T10:01:00.000Z' });
  });

  it('热游标 → 查询窗口 = 游标 - 2s 回看；空批次不推进游标', async () => {
    const cursorAt = '2026-10-22T10:01:00.000Z';
    const { sweeper, prisma, replayed, store, redis } = makeSweeper({
      rows: [],
      store: { [CURSOR_KEY]: JSON.stringify({ cursor: cursorAt }) },
    });

    await sweeper.sweep();

    const arg = prisma.event.findMany.mock.calls[0][0];
    expect((arg.where.occurredAt.gte as Date).toISOString()).toBe('2026-10-22T10:00:58.000Z');
    expect(replayed).toHaveLength(0);
    expect(redis.set).not.toHaveBeenCalled();
    expect(JSON.parse(store.get(CURSOR_KEY)!)).toEqual({ cursor: cursorAt });
  });

  it('Redis 不可用 → 零动作（实时路径不受影响）', async () => {
    const { sweeper, prisma } = makeSweeper({ redisDown: true });
    await sweeper.sweep();
    expect(prisma.event.findMany).not.toHaveBeenCalled();
  });

  it('锁被其他实例持有 → 本轮跳过', async () => {
    const { sweeper, prisma } = makeSweeper({ lockTaken: true });
    await sweeper.sweep();
    expect(prisma.event.findMany).not.toHaveBeenCalled();
  });

  it('查询异常 → 吞掉不抛（cron 安全，下一周期重试）', async () => {
    const { sweeper } = makeSweeper({ rejectQuery: true });
    await expect(sweeper.sweep()).resolves.toBeUndefined();
  });
});
