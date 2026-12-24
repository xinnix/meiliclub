import { Injectable, Logger } from '@nestjs/common';
import { AcquisitionLinkService } from './acquisition-link.service';
import { AcquisitionLinkNotifyService } from './acquisition-notify.service';

const QUOTA_CHANGE_TYPES = new Set([
  'balance_low',
  'balance_exhausted',
  'quota_expire_soon',
  'balance_increased',
]);

/**
 * 企微「获客助手」回调事件（Event=customer_acquisition）业务分发：
 * - link_unavailable / delete_link：本地对应链接标 DELETED（记原因）+ 通知
 * - balance_low / balance_exhausted / quota_expire_soon / balance_increased：通知
 * - 其余事件（客户打开链接/发起好友请求等，部分经营类目专属）仅保留 WecomEvent 原始落库
 * 全部吞异常只记日志，绝不阻断回调响应。
 */
@Injectable()
export class AcquisitionLinkCallbackService {
  private readonly logger = new Logger(AcquisitionLinkCallbackService.name);

  constructor(
    private readonly acquisitionLinkService: AcquisitionLinkService,
    private readonly notifyService: AcquisitionLinkNotifyService,
  ) {}

  async handleCustomerAcquisitionEvent(parsed: Record<string, string>): Promise<void> {
    try {
      const changeType = parsed.ChangeType;
      if (!changeType) return;

      if (QUOTA_CHANGE_TYPES.has(changeType)) {
        await this.notifyService.notifyQuota(changeType as any, {
          balance: parsed.Balance ?? parsed.balance,
          expireTime: parsed.ExpireTime ?? parsed.expireTime,
          expireQuotaNum: parsed.ExpireQuotaNum ?? parsed.expireQuotaNum,
        });
        return;
      }

      if (changeType === 'link_unavailable' || changeType === 'delete_link') {
        const linkId = parsed.LinkId ?? parsed.linkId ?? '';
        let link: any = null;
        if (linkId) {
          const reason = changeType === 'link_unavailable' ? 'LINK_UNAVAILABLE' : 'DELETE_LINK';
          link = await this.acquisitionLinkService.markDeletedByLinkId(linkId, reason);
          if (!link) {
            this.logger.warn(
              `获客链接回调未匹配本地记录 changeType=${changeType} linkId=${linkId}`,
            );
          }
        }
        await this.notifyService.notifyLink(changeType, link ? { ...link, linkId } : { linkId });
        return;
      }

      this.logger.log(`获客助手回调事件已落库（无业务分支）: ChangeType=${changeType}`);
    } catch (err: any) {
      this.logger.warn(
        `获客助手回调事件处理失败 ChangeType=${parsed?.ChangeType}: ${err?.message ?? err}`,
      );
    }
  }
}
