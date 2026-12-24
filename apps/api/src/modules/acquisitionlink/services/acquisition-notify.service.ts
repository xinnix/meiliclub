import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { getNotifyRule } from '../../notify/notify-template';
import { NotifyService } from '../../notify/notify.service';

/** UTC+8 日期桶（按日去重，防企微回调重试刷屏） */
export function utc8DayBucket(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface AcquisitionRecipient {
  recipientType: 'STAFF' | 'ADMIN';
  recipientId: string;
  wecomUserid: string;
}

/**
 * 获客助手告警通知：
 * 接收人 =「经营日报推送目标」同一来源（平台参数 aibot 组 AIBOT_DAILY_REPORT_CHATID）。
 * 该键可填企微 userid（单聊）或群 chatid（群聊）——通知中心当前仅支持企微应用消息单聊，
 * 群 chatid 暂无法投递，记录 warn 日志跳过（待确认是否接智能机器人长连接）。
 * 同类告警按日 dedupeKey 去重（Notification.dedupeKey 唯一）。
 */
@Injectable()
export class AcquisitionLinkNotifyService {
  private readonly logger = new Logger(AcquisitionLinkNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notify: NotifyService,
  ) {}

  /** 解析接收人：优先员工（企微成员），其次管理员，均未建档则仍按 userid 发送 */
  async resolveRecipient(): Promise<AcquisitionRecipient | null> {
    const target = this.settings.get('AIBOT_DAILY_REPORT_CHATID')?.trim();
    if (!target) {
      this.logger.warn('未配置 AIBOT_DAILY_REPORT_CHATID，跳过获客助手告警通知');
      return null;
    }
    // 群 chatid（wr 前缀或含 ':'）无法用应用消息单聊投递
    if (target.startsWith('wr') || target.includes(':')) {
      this.logger.warn(
        `AIBOT_DAILY_REPORT_CHATID=${target} 为群聊 chatid，通知中心应用消息暂不支持群聊，跳过获客助手告警`,
      );
      return null;
    }
    const [employee, admin] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { wecomUserid: target },
        select: { id: true, wecomUserid: true },
      }),
      this.prisma.admin.findUnique({
        where: { wecomUserid: target },
        select: { id: true },
      }),
    ]);
    if (employee?.wecomUserid) {
      return {
        recipientType: 'STAFF',
        recipientId: employee.id,
        wecomUserid: employee.wecomUserid,
      };
    }
    if (admin) {
      return { recipientType: 'ADMIN', recipientId: admin.id, wecomUserid: target };
    }
    return { recipientType: 'STAFF', recipientId: target, wecomUserid: target };
  }

  private async dispatchAlert(params: {
    bizType: 'ACQUISITION.QUOTA_ALERT' | 'ACQUISITION.LINK_ALERT';
    eventKey: string;
    title: string;
    body: string;
    payload: Record<string, unknown>;
  }): Promise<boolean> {
    try {
      const rule = getNotifyRule(params.bizType);
      if (!rule) return false;
      const recipient = await this.resolveRecipient();
      if (!recipient) return false;
      const card = rule.buildCard({
        vars: { title: params.title, body: params.body },
        settings: this.settings,
      });
      const day = utc8DayBucket();
      const result = await this.notify.dispatch({
        bizType: rule.bizType,
        recipientType: recipient.recipientType,
        recipientId: recipient.recipientId,
        wecomUserid: recipient.wecomUserid,
        title: card.title,
        body: card.body,
        linkAppid: card.appid,
        linkPage: card.page,
        payload: params.payload,
        dedupeKey: `${rule.bizType}:${params.eventKey}:${day}`,
      });
      return Boolean(result);
    } catch (err: any) {
      this.logger.warn(`获客助手告警通知失败 ${params.bizType}: ${err?.message ?? err}`);
      return false;
    }
  }

  /** 额度类告警（按日去重：同类告警每日一条） */
  async notifyQuota(
    changeType: 'balance_low' | 'balance_exhausted' | 'quota_expire_soon' | 'balance_increased',
    vars: { balance?: unknown; expireTime?: unknown; expireQuotaNum?: unknown } = {},
  ): Promise<boolean> {
    const balance = vars.balance != null ? String(vars.balance) : '';
    const expireTime = vars.expireTime != null ? String(vars.expireTime) : '';
    const expireQuotaNum = vars.expireQuotaNum != null ? String(vars.expireQuotaNum) : '';
    let title = '获客助手额度告警';
    let body = '';
    switch (changeType) {
      case 'balance_low':
        title = '获客助手额度不足';
        body = `获客助手剩余额度${balance ? ` ${balance} 次` : '已低于 20 次'}，请及时充值以免影响获客链接使用。`;
        break;
      case 'balance_exhausted':
        title = '获客助手额度已用尽';
        body = '获客助手额度已耗尽，获客链接将无法继续添加客户，请尽快充值。';
        break;
      case 'quota_expire_soon':
        title = '获客助手额度即将过期';
        body = `获客助手有${expireQuotaNum ? ` ${expireQuotaNum} 次` : ''}额度将于${expireTime ? ` ${expireTime} ` : '近期'}过期，请及时使用。`;
        break;
      case 'balance_increased':
        title = '获客助手额度到账';
        body = `获客助手额度已增加${balance ? `，当前剩余 ${balance} 次` : ''}。`;
        break;
    }
    return this.dispatchAlert({
      bizType: 'ACQUISITION.QUOTA_ALERT',
      eventKey: changeType,
      title,
      body,
      payload: { changeType, balance, expireTime, expireQuotaNum },
    });
  }

  /** 链接类告警（按链接按日去重） */
  async notifyLink(
    changeType: 'link_unavailable' | 'delete_link',
    link: {
      linkId: string;
      linkName?: string | null;
      campaignName?: string | null;
      customerChannel?: string | null;
    } | null,
  ): Promise<boolean> {
    const linkId = link?.linkId ?? '';
    const label = link?.campaignName || link?.linkName || linkId;
    const title = changeType === 'link_unavailable' ? '获客链接失效' : '获客链接已删除';
    const body =
      changeType === 'link_unavailable'
        ? `获客链接「${label}」（${linkId}）配置的成员全部异常，链接已不可用，请检查成员在职/可用状态并编辑接待范围。`
        : `获客链接「${label}」（${linkId}）已在企业微信侧删除，链接已不可用。`;
    return this.dispatchAlert({
      bizType: 'ACQUISITION.LINK_ALERT',
      eventKey: `${changeType}:${linkId || 'unknown'}`,
      title,
      body,
      payload: {
        changeType,
        linkId,
        linkName: link?.linkName ?? null,
        campaignName: link?.campaignName ?? null,
        customerChannel: link?.customerChannel ?? null,
      },
    });
  }
}
