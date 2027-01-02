import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@meiliclub/database';
import type { Event, Notification } from '@meiliclub/database';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { detectImageFormat } from '../../shared/utils/image-format';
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
/** 卡片头像下载超时（ms）与大小上限（字节）：避免坏头像拖慢/打爆通知派发 */
const CARD_AVATAR_FETCH_TIMEOUT_MS = 5_000;
const CARD_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
/** 企微客户端加载不到的主机（本地地址发卡不可用） */
const NON_PUBLIC_HOST_RE = /^(localhost|127\.)/;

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
    private readonly fileStorage: FileStorageService,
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
   * 消费企微加好友相关事件：
   * - channel.beautician_bound → 「新顾客绑定」；
   * - channel.beautician_switch_skipped → 「顾客绑定未切换」。
   * 其余事件忽略。
   */
  async handleEvent(event: Event): Promise<Notification | null> {
    if (event.type === 'channel.beautician_bound') return this.handleBeauticianBound(event);
    if (event.type === 'channel.beautician_switch_skipped') {
      return this.handleBeauticianSwitchSkipped(event);
    }
    return null;
  }

  /**
   * channel.beautician_bound 事件 → 通知「新顾客绑定」。
   * 接收人解析：binding → StoreStaff → Employee.wecomUserid；
   * Employee 缺 wecomUserid 时落 SKIPPED（供后台排查）并记日志。
   * dedupeKey 用 event.id：同一条事件重放/补扫幂等，而同一顾客换绑新美容师产生新事件仍会通知。
   */
  private async handleBeauticianBound(event: Event): Promise<Notification | null> {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const bindingId = typeof payload.bindingId === 'string' ? payload.bindingId : '';
    if (!bindingId) {
      this.logger.warn(`channel.beautician_bound 事件缺 bindingId event=${event.id}`);
      return null;
    }
    // 离职交接批量迁移的绑定变更不是「新顾客绑定」：不推给接手人，避免 N 条通知刷屏
    if (payload.source === 'ADMIN_HANDOVER') return null;

    const binding = await this.prisma.channelBinding.findUnique({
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
    });
    if (!binding) {
      this.logger.warn(`channel.beautician_bound 找不到绑定 bindingId=${bindingId}`);
      return null;
    }

    const customerId = binding.userId ?? event.userId ?? '';
    const payloadContactId = typeof payload.contactId === 'string' ? payload.contactId : '';
    // 昵称/头像数据源：User.nickname 优先，Contact.nickname 兜底（加好友回调回填的企微昵称）；
    // Contact 按事件 contactId → externalUserId → binding.userId 逐级定位。
    const [user, contact] = await Promise.all([
      customerId
        ? this.prisma.user.findUnique({
            where: { id: customerId },
            select: { id: true, nickname: true },
          })
        : Promise.resolve(null),
      this.findCustomerContact({
        contactId: event.contactId ?? payloadContactId,
        externalUserId: event.externalUserId,
        userId: binding.userId ?? event.userId,
      }),
    ]);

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
    const customerNickname = user?.nickname?.trim() || contact?.nickname?.trim() || null;
    const avatarUrl = await this.prepareCardAvatarUrl(contact?.avatarUrl);

    const rule = getNotifyRule('STAFF.BEAUTICIAN_BOUND')!;
    const card = rule.buildCard({
      vars: {
        customerId,
        customerNickname,
        customerAvatarUrl: avatarUrl,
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
        contactId: contact?.id ?? null,
        storeId: binding.storeId ?? null,
        ...(avatarUrl ? { avatarUrl } : {}),
      },
      dedupeKey: `${rule.bizType}:${event.id}`,
      skipReason: wecomUserid ? null : 'SKIPPED_NO_WECOM_USERID',
    });
  }

  /**
   * channel.beautician_switch_skipped 事件（跨店加好友但换绑次数已用完）→ 通知「顾客绑定未切换」。
   * 接收人：本次扫码接待员工 = payload.attemptedStoreStaffId → StoreStaff → Employee.wecomUserid；
   * Employee 缺 wecomUserid 时落 SKIPPED（供后台排查）并记日志。
   * 文案只带顾客昵称、原门店名、原美容师名与原因，不暴露内部 id/手机号。
   * dedupeKey 用 event.id：同一条事件重放/补扫幂等。
   */
  private async handleBeauticianSwitchSkipped(event: Event): Promise<Notification | null> {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const reason = typeof payload.reason === 'string' ? payload.reason : '';
    if (reason !== 'REBIND_LIMIT_EXCEEDED') return null;

    const attemptedStoreStaffId =
      typeof payload.attemptedStoreStaffId === 'string' ? payload.attemptedStoreStaffId : '';
    if (!attemptedStoreStaffId) {
      this.logger.warn(
        `channel.beautician_switch_skipped 事件缺 attemptedStoreStaffId event=${event.id}`,
      );
      return null;
    }

    const attemptedStaff = await this.prisma.storeStaff.findUnique({
      where: { id: attemptedStoreStaffId },
      select: {
        id: true,
        employee: { select: { id: true, wecomUserid: true, name: true } },
      },
    });
    const employee = attemptedStaff?.employee ?? null;
    if (!employee) {
      this.logger.warn(
        `channel.beautician_switch_skipped 无法解析接待员工 attemptedStoreStaffId=${attemptedStoreStaffId}`,
      );
      return null;
    }

    const previousStoreId =
      typeof payload.previousStoreId === 'string' ? payload.previousStoreId : '';
    const previousStoreStaffId =
      typeof payload.previousStoreStaffId === 'string' ? payload.previousStoreStaffId : '';

    const customerId = event.userId ?? '';
    const payloadContactId = typeof payload.contactId === 'string' ? payload.contactId : '';
    // 昵称/头像数据源：User.nickname 优先，Contact.nickname 兜底（加好友回调回填的企微昵称）；
    // 原绑定门店/美容师名用于文案说明「绑定保持为何处」。
    const [user, contact, previousStore, previousStaff] = await Promise.all([
      customerId
        ? this.prisma.user.findUnique({
            where: { id: customerId },
            select: { id: true, nickname: true },
          })
        : Promise.resolve(null),
      this.findCustomerContact({
        contactId: event.contactId ?? payloadContactId,
        externalUserId: event.externalUserId,
        userId: event.userId,
      }),
      previousStoreId
        ? this.prisma.store.findUnique({
            where: { id: previousStoreId },
            select: { name: true },
          })
        : Promise.resolve(null),
      previousStoreStaffId
        ? this.prisma.storeStaff.findUnique({
            where: { id: previousStoreStaffId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    const wecomUserid = employee.wecomUserid ?? null;
    const customerNickname = user?.nickname?.trim() || contact?.nickname?.trim() || null;
    const avatarUrl = await this.prepareCardAvatarUrl(contact?.avatarUrl);

    const rule = getNotifyRule('STAFF.BEAUTICIAN_SWITCH_SKIPPED')!;
    const card = rule.buildCard({
      vars: {
        customerId,
        customerNickname,
        customerAvatarUrl: avatarUrl,
        previousStoreName: previousStore?.name ?? null,
        previousStoreStaffName: previousStaff?.name ?? null,
      },
      settings: this.settings,
    });

    return this.dispatch({
      bizType: rule.bizType,
      recipientType: rule.recipientType,
      recipientId: employee.id,
      wecomUserid,
      title: card.title,
      body: card.body,
      linkAppid: card.appid,
      linkPage: card.page,
      payload: {
        eventId: event.id,
        employeeId: employee.id,
        customerId,
        contactId: contact?.id ?? null,
        attemptedStoreStaffId,
        previousStoreId: previousStoreId || null,
        previousStoreStaffId: previousStoreStaffId || null,
        ...(avatarUrl ? { avatarUrl } : {}),
      },
      dedupeKey: `${rule.bizType}:${event.id}`,
      skipReason: wecomUserid ? null : 'SKIPPED_NO_WECOM_USERID',
    });
  }

  /** 按事件线索定位顾客 Contact（contactId 最准，其次 externalUserId，最后同 userId 的最近联系人） */
  private async findCustomerContact(input: {
    contactId?: string | null;
    externalUserId?: string | null;
    userId?: string | null;
  }): Promise<{ id: string; nickname: string | null; avatarUrl: string | null } | null> {
    const select = { id: true, nickname: true, avatarUrl: true };
    if (input.contactId) {
      const byId = await this.prisma.contact.findUnique({
        where: { id: input.contactId },
        select,
      });
      if (byId) return byId;
    }
    if (input.externalUserId) {
      const byExternal = await this.prisma.contact.findUnique({
        where: { externalUserId: input.externalUserId },
        select,
      });
      if (byExternal) return byExternal;
    }
    if (input.userId) {
      return this.prisma.contact.findFirst({
        where: { userId: input.userId },
        orderBy: { lastActiveAt: 'desc' },
        select,
      });
    }
    return null;
  }

  /**
   * 通知卡片头像：企微/第三方头像 URL 有时效且可能非 https，下载校验（PNG/JPEG 魔数）
   * 后转存到仓库文件存储，返回企微客户端可直接加载的 https 公网地址。
   * 任何一步失败（下载/格式/上传/地址非公网 https）都降级 null，无图仍出卡。
   */
  private async prepareCardAvatarUrl(raw: string | null | undefined): Promise<string | null> {
    const source = typeof raw === 'string' ? raw.trim() : '';
    if (!source) return null;
    try {
      const resp = await fetch(source, {
        signal: AbortSignal.timeout(CARD_AVATAR_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        this.logger.warn(`通知卡片头像下载失败（降级无图）status=${resp.status} url=${source}`);
        return null;
      }
      const buffer = Buffer.from(await resp.arrayBuffer());
      if (buffer.length > CARD_AVATAR_MAX_BYTES) {
        this.logger.warn(`通知卡片头像过大（降级无图）bytes=${buffer.length} url=${source}`);
        return null;
      }
      const format = detectImageFormat(buffer);
      if (format === 'unknown') {
        this.logger.warn(`通知卡片头像格式不支持（降级无图）bytes=${buffer.length} url=${source}`);
        return null;
      }
      const stored = await this.fileStorage.upload(
        {
          fieldname: 'media',
          originalname: `contact-avatar.${format === 'png' ? 'png' : 'jpg'}`,
          encoding: '7bit',
          mimetype: format === 'png' ? 'image/png' : 'image/jpeg',
          size: buffer.length,
          buffer,
        },
        'images/contact-avatar',
      );
      const usable = toPublicHttpsUrl(stored.url);
      if (!usable) {
        this.logger.warn(`通知卡片头像转存地址不可公网 https 加载（降级无图）: ${stored.url}`);
        return null;
      }
      return usable;
    } catch (err) {
      this.logger.warn(`通知卡片头像处理失败（降级无图）url=${source}: ${(err as Error).message}`);
      return null;
    }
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

    const avatarUrl = extractNotificationAvatarUrl(row.payload);
    const result = await this.sender.sendStaffCard(row.wecomUserid, {
      title: row.title,
      body: row.body,
      appid: row.linkAppid ?? '',
      page: row.linkPage ?? '',
      ...(avatarUrl ? { avatarUrl } : {}),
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

/** 从 Notification.payload 取已转存的卡片头像地址（缺省/非法类型 → null） */
function extractNotificationAvatarUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = (payload as Record<string, unknown>).avatarUrl;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/** 仅放行公网 https 地址（企微卡片 source.icon_url 要求客户端可直接加载） */
function toPublicHttpsUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (NON_PUBLIC_HOST_RE.test(url.hostname)) return null;
    return raw;
  } catch {
    return null;
  }
}
