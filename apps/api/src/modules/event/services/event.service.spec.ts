import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventService, EVENT_RECEIVED } from './event.service';

/**
 * 统一事件流 EventService（vision §4.3 / backlog V2 #1）：
 * - type 目录校验 + payload zod 拦截 + source 回填
 * - dedupeKey 冲突（P2002）静默跳过
 * - best-effort 红线：任何异常不抛出（绝不阻断主业务）
 */
function makeService(overrides: Record<string, any> = {}) {
  const created: any[] = [];
  const prisma: any = {
    event: {
      create: vi.fn(async ({ data }: any) => {
        if (overrides.rejectDedupe && data.dedupeKey === 'dup') {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        if (overrides.rejectDb) throw new Error('db down');
        created.push(data);
        return { id: 'evt_1', ...data };
      }),
    },
  };
  const eventEmitter: any = { emit: vi.fn() };
  const service = new EventService(prisma, eventEmitter);
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, prisma, eventEmitter, created };
}

describe('EventService.emit', () => {
  beforeEach(() => vi.clearAllMocks());

  it('合法事件 → 落库（type/category 按目录回填，缺省 source 用目录默认）+ 广播', async () => {
    const { service, eventEmitter, created } = makeService();
    const result = await service.emit({
      type: 'trade.order_paid',
      orderId: undefined,
      contactId: 'c1',
      payload: { orderId: 'o1', orderNo: 'NO1', amountFen: 9900 },
      dedupeKey: 'order-paid:o1',
      occurredAt: new Date('2026-10-14T10:00:00Z'),
    } as any);
    expect(result).not.toBeNull();
    expect(created[0]).toMatchObject({
      type: 'trade.order_paid',
      category: 'trade',
      source: 'mall',
      contactId: 'c1',
      dedupeKey: 'order-paid:o1',
    });
    expect(eventEmitter.emit).toHaveBeenCalledWith(EVENT_RECEIVED, expect.any(Object));
  });

  it('未知 type（未登记目录）→ 丢弃不落库', async () => {
    const { service, created } = makeService();
    const result = await service.emit({ type: 'alien.nope', payload: {} } as any);
    expect(result).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('payload 违反目录 zod → 丢弃不抛出', async () => {
    const { service, created } = makeService();
    const result = await service.emit({
      type: 'trade.order_paid',
      payload: { orderId: 'o1' /* 缺 orderNo */ },
    } as any);
    expect(result).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('dedupeKey 冲突（P2002）→ 返回 null 静默跳过（重放保护）', async () => {
    const { service, eventEmitter } = makeService({ rejectDedupe: true });
    const result = await service.emit({
      type: 'behavior.page_viewed',
      payload: { path: '/p' },
      dedupeKey: 'dup',
    } as any);
    expect(result).toBeNull();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('DB 故障 → 吞异常返回 null（best-effort，绝不阻断主业务）', async () => {
    const { service } = makeService({ rejectDb: true });
    await expect(
      service.emit({ type: 'behavior.page_viewed', payload: { path: '/p' } } as any),
    ).resolves.toBeNull();
  });

  it('显式 source 覆盖目录默认', async () => {
    const { service, created } = makeService();
    await service.emit({
      type: 'trade.order_created',
      source: 'kf',
      payload: { orderId: 'o1', orderNo: 'NO1' },
    } as any);
    expect(created[0].source).toBe('kf');
  });
});
