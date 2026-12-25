import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@meiliclub/database';
import type { Event, Notification } from '@meiliclub/database';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  getNotifyRule,
  resolveNotifyEnabled,
  resolveStaffMiniAppId,
  type NotifyRecipientType,
} from './notify-template';
import {
  WecomAppMessageSender,
  isCardFallbackTextError,
  type WecomSendResult,
} from './wecom-app-message.sender';

/** 失败重试上限（达到后不再自动重试，留给人工点重试） */
export const NOTIFY_MAX_RETRY = 3;
/** 单轮定时重试扫描上限 */
const RETRY_BATCH_SIZE = 50;

export interface DispatchInput {
  bizType: string;
  recipientType: NotifyRecipientType;
  recipientId: string;
  wecomUserid?: string | null;
  title: string;
  body: string;
  linkAppid?: string | null;
  linkPage?: string | null;
  payload?: Record<string, unknown> | null;
  dedupeKey: string;
  /** 非空 = 直接落 SKIPPED（如接收人缺 wecomUserid），不发起发送 */
  skipReason?: string | null;
}

export interface TestSendInput {
  wecomUserid: string;
  title?: string;
  body?: string;
  page?: string;
}

/**
 * 通知中心派发服务（2026-12-21 通知中心 P0）：
 * 查开关 → 幂等插入 Notification（dedupeKey 唯一，P2002 静默跳过）→ 按 channel 交 sender →
 * 更新 status/error/sentAt。发送失败绝不抛给业务方（listener 侧同样吞异常）。
 * 定时 retryFailed 每 5 分钟重扫 FAILED && retryCount < 3 的行重发。
 */
@Injectable()
export class NotifyService {
  private readonly logger = new Logger(NotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly sender: WecomAppMessageSender,
  ) {}

  /** 统一派发入口（幂等；异常收敛为 warn + null） */
  async dispatch(input: DispatchInput): Promise<Notification | null> {
    try {
      const rule = getNotifyRule(input.bizType);
      if (!rule) {
        this.logger.warn(`未注册的通知类型: ${input.bizType}`);
        return null;
      }
      if (!resolveNotifyEnabled(this.settings, rule.enabledSettingKey)) {
        return null; // 运营开关关闭：不推送也不落记录
      }

      const preSkipped = Boolean(input.skipReason);
      let row: Notification;
      try {
        row = await this.prisma.notification.create({
          data: {
            bizType: input.bizType,
            channel: rule.channel,
            recipientType: input.recipientType,
            recipientId: input.recipientId,
            wecomUserid: input.wecomUserid ?? null,
            title: input.title,
            body: input.body,
            linkAppid: input.linkAppid ?? null,
            linkPage: input.linkPage ?? null,
            payload: (input.payload ?? undefined) as Prisma.InputJsonValue | undefined,
            status: preSkipped ? 'SKIPPED' : 'PENDING',
            error: preSkipped ? (input.skipReason ?? null) : null,
            dedupeKey: input.dedupeKey,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return null; // dedupeKey 冲突：事件重放/补扫，已投递过
        }
        throw err;
      }

      if (preSkipped) {
        this.logger.warn(`通知已跳过 id=${row.id} bizType=${row.bizType}: ${input.skipReason}`);
        return row;
      }
      return await this.deliver(row);
    } catch (err) {
      this.logger.warn(
        `通知派发失败 bizType=${input.bizType} dedupeKey=${input.dedupeKey}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * channel.beautician_bound 事件 → 通知「新顾客绑定」。
   * 接收人解析：binding → StoreStaff → Employee.wecomUserid；
   * Employee 缺 wecomUserid 时落 SKIPPED（供后台排查）并记日志。
   * dedupeKey 用 event.id：同一条事件重放/补扫幂等，而同一顾客换绑新美容师产生新事件仍会通知。
   */
  async handleEvent(event: Event): Promise<Notification | null> {
    if (event.type !== 'channel.beautician_bound') return null;
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const bindingId = typeof payload.bindingId === 'string' ? payload.bindingId : '';
    if (!bindingId) {
      this.logger.warn(`channel.beautician_bound 事件缺 bindingId event=${event.id}`);
      return null;
    }

    const [binding, user] = await Promise.all([
      this.prisma.channelBinding.findUnique({
        where: { id: bindingId },
        select: {
          id: true,
          userId: true,
          storeId: true,
          storeStaffId: true,
          store: { select: { name: true } },
          storeStaff: {
            select: {
              id: true,
              employee: { select: { id: true, wecomUserid: true, name: true } },
            },
          },
        },
      }),
      event.userId
        ? this.prisma.user.findUnique({
            where: { id: event.userId },
            select: { id: true, nickname: true },
          })
        : Promise.resolve(null),
    ]);

    if (!binding) {
      this.logger.warn(`channel.beautician_bound 找不到绑定 bindingId=${bindingId}`);
      return null;
    }

    // 接收人：StoreStaff 配对的 Employee；未配对时回退事件 payload.employeeId 查 Employee
    let employee: { id: string; wecomUserid: string | null; name: string } | null =
      binding.storeStaff?.employee ?? null;
    if (!employee && typeof payload.employeeId === 'string' && payload.employeeId) {
      employee = await this.prisma.employee.findUnique({
        where: { id: payload.employeeId },
        select: { id: true, wecomUserid: true, name: true },
      });
    }
    const employeeId =
      employee?.id ??
      binding.storeStaff?.employee?.id ??
      (typeof payload.employeeId === 'string' ? payload.employeeId : '');
    if (!employeeId) {
      this.logger.warn(`channel.beautician_bound 无法解析接收员工 bindingId=${bindingId}`);
      return null;
    }
    const wecomUserid = employee?.wecomUserid ?? null;
    const customerId = binding.userId ?? event.userId ?? '';

    const rule = getNotifyRule('STAFF.BEAUTICIAN_BOUND')!;
    const card = rule.buildCard({
      vars: {
        customerId,
        customerNickname: user?.nickname ?? null,
        storeName: binding.store?.name ?? null,
      },
      settings: this.settings,
    });

    return this.dispatch({
      bizType: rule.bizType,
      recipientType: rule.recipientType,
      recipientId: employeeId,
      wecomUserid,
      title: card.title,
      body: card.body,
      linkAppid: card.appid,
      linkPage: card.page,
      payload: {
        eventId: event.id,
        bindingId,
        employeeId,
        customerId,
        storeId: binding.storeId ?? null,
      },
      dedupeKey: `${rule.bizType}:${event.id}`,
      skipReason: wecomUserid ? null : 'SKIPPED_NO_WECOM_USERID',
    });
  }

  /**
   * 手动重试单条（管理端）：正常 SENT/READ 为终态不重发；
   * 降级纯文本的 SENT（error 带 FALLBACK_TEXT 标记）允许重试，配置修复后重发可点击卡片。
   */
  async retryOne(id: string): Promise<Notification> {
    const row = await this.prisma.notification.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('通知记录不存在');
    if (row.status === 'READ') return row;
    if (row.status === 'SENT' && !isCardFallbackTextError(row.error)) return row;
    return this.deliver(row, { countRetry: true });
  }

  /** 定时重试：每 5 分钟扫 FAILED 且 retryCount < 3 的通知重发（发送失败不抛） */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailed(): Promise<{ retried: number; sent: number }> {
    try {
      const rows = await this.prisma.notification.findMany({
        where: {
          status: 'FAILED',
          retryCount: { lt: NOTIFY_MAX_RETRY },
          channel: 'WECOM_APP',
        },
        orderBy: { createdAt: 'asc' },
        take: RETRY_BATCH_SIZE,
      });
      let sent = 0;
      for (const row of rows) {
        try {
          const updated = await this.deliver(row, { countRetry: true });
          if (updated.status === 'SENT') sent++;
        } catch (err) {
          this.logger.warn(`通知重试失败 id=${row.id}: ${(err as Error).message}`);
        }
      }
      if (rows.length > 0) {
        this.logger.log(`通知重试: 扫描 ${rows.length} 条，成功 ${sent} 条`);
      }
      return { retried: rows.length, sent };
    } catch (err) {
      this.logger.warn(`通知重试扫描失败: ${(err as Error).message}`);
      return { retried: 0, sent: 0 };
    }
  }

  /** 发送测试卡片（真机验证 pagepath / appid 关联用；落库留给正式派发链路） */
  async testSend(input: TestSendInput): Promise<WecomSendResult> {
    const appid = resolveStaffMiniAppId(this.settings);
    return this.sender.sendStaffCard(input.wecomUserid, {
      title: input.title?.trim() || '通知测试',
      body: input.body?.trim() || '这是一条通知测试消息，点击打开员工端',
      appid,
      page: input.page?.trim() || 'pages/index/today',
    });
  }

  /** 按 channel 发送并回写状态（WECOM_APP 首期唯一通道） */
  private async deliver(
    row: Notification,
    opts: { countRetry?: boolean } = {},
  ): Promise<Notification> {
    if (!row.wecomUserid) {
      this.logger.warn(`通知缺 wecomUserid，跳过 id=${row.id} recipientId=${row.recipientId}`);
      return this.prisma.notification.update({
        where: { id: row.id },
        data: {
          status: 'SKIPPED',
          error: row.error || 'SKIPPED_NO_WECOM_USERID',
          ...(opts.countRetry ? { retryCount: { increment: 1 } } : {}),
        },
      });
    }

    const result = await this.sender.sendStaffCard(row.wecomUserid, {
      title: row.title,
      body: row.body,
      appid: row.linkAppid ?? '',
      page: row.linkPage ?? '',
    });

    const updated = await this.prisma.notification.update({
      where: { id: row.id },
      data: {
        status: result.status,
        error: result.error ?? null,
        ...(result.status === 'SENT' ? { sentAt: new Date() } : {}),
        ...(opts.countRetry ? { retryCount: { increment: 1 } } : {}),
      },
    });
    if (result.status !== 'SENT') {
      this.logger.warn(
        `通知发送未成功 id=${row.id} status=${result.status}: ${result.error ?? ''}`,
      );
    }
    return updated;
  }
}
