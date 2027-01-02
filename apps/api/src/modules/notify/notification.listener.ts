import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Event } from '@meiliclub/database';
import { EVENT_RECEIVED } from '../event/services/event.service';
import { NotifyService } from './notify.service';

/**
 * 通知事件监听器：订阅统一事件流 EVENT_RECEIVED，把 channel.beautician_bound
 * 转给 NotifyService 派发「新顾客绑定」通知，把 channel.beautician_switch_skipped
 * 转给 NotifyService 派发「顾客绑定未切换」通知（仅此两类事件会触发企微推送）。
 * 业务侧零侵入（ChannelBindingService 已发事件，无需改动）；整体吞异常，
 * 绝不炸回 emit 调用方（加好友主链路）。
 */
@Injectable()
export class NotificationListener {
  private readonly logger = new Logger(NotificationListener.name);

  constructor(private readonly notifyService: NotifyService) {}

  @OnEvent(EVENT_RECEIVED, { async: true })
  async onEventReceived(event: Event): Promise<void> {
    try {
      if (
        !event ||
        (event.type !== 'channel.beautician_bound' &&
          event.type !== 'channel.beautician_switch_skipped')
      )
        return;
      await this.notifyService.handleEvent(event);
    } catch (err) {
      this.logger.warn(
        `通知事件处理失败 type=${event?.type} event=${event?.id}: ${(err as Error).message}`,
      );
    }
  }
}
