import { describe, expect, it, vi } from 'vitest';
import { NotificationListener } from './notification.listener';

describe('NotificationListener', () => {
  it('channel.beautician_bound 事件转交 NotifyService.handleEvent', async () => {
    const handleEvent = vi.fn().mockResolvedValue(null);
    const listener = new NotificationListener({ handleEvent } as any);
    const event = {
      id: 'evt_1',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: { bindingId: 'b1', storeStaffId: 'st1', employeeId: 'emp_1', source: 'WECOM_ADD' },
    } as any;

    await listener.onEventReceived(event);

    expect(handleEvent).toHaveBeenCalledWith(event);
  });

  it('channel.beautician_switch_skipped 事件同样转交 NotifyService.handleEvent', async () => {
    const handleEvent = vi.fn().mockResolvedValue(null);
    const listener = new NotificationListener({ handleEvent } as any);
    const event = {
      id: 'evt_skip',
      type: 'channel.beautician_switch_skipped',
      userId: 'u1',
      payload: {
        reason: 'REBIND_LIMIT_EXCEEDED',
        attemptedStoreStaffId: 'st-new',
      },
    } as any;

    await listener.onEventReceived(event);

    expect(handleEvent).toHaveBeenCalledWith(event);
  });

  it('其他事件类型忽略', async () => {
    const handleEvent = vi.fn();
    const listener = new NotificationListener({ handleEvent } as any);
    await listener.onEventReceived({ id: 'e2', type: 'trade.order_paid', payload: {} } as any);
    expect(handleEvent).not.toHaveBeenCalled();
  });

  it('handleEvent 抛错被吞（不影响 emit 主链路）', async () => {
    const handleEvent = vi.fn().mockRejectedValue(new Error('boom'));
    const listener = new NotificationListener({ handleEvent } as any);
    await expect(
      listener.onEventReceived({ id: 'e3', type: 'channel.beautician_bound', payload: {} } as any),
    ).resolves.toBeUndefined();
  });
});
