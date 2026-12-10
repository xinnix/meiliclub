import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { RedisService } from '../../../shared/services/redis.service';
import { resolveServerUrl } from '../../../shared/utils/file-url';
import { resolveCardCoverUrl } from '../../../shared/utils/wecom-card';

/** KF 主动触达窗口：用户 48h 内与 KF 有交互才可 send_msg（微信规则，口径同 enter-welcome） */
const KF_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * 营销发券站外通知（item 35，best-effort）：发放单建好后查用户关联企微客户（Contact.userId
 * OneID 反查）是否在 KF 48h 交互窗口内——在窗口内则 KF send_msg 小程序卡片（pagepath 直达
 * redeem 页，点击即「领取+使用」），成功置发放单 NOTIFIED；不在窗口/无关联客户/任何失败
 * 一律静默降级留 PENDING（进站弹窗自然承接），绝不影响发放主链路。
 *
 * 依赖图说明：本服务是 marketing 模块唯一的消息出口，经局部声明 WecomApiService
 * （不 import WecomModule/WechatKfModule，先例 AgentResolverService）；2026-12-10 owner
 * 拍板 GRANT_COUPON 允许窗口内自动卡片（原「不外发任何消息」红线仅 SUGGEST_COUPON 保留）。
 */
@Injectable()
export class MarketingGrantNotifyService {
  private readonly logger = new Logger(MarketingGrantNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  async notifyGrant(input: {
    grantId: string;
    userId: string;
    couponToken: string;
    templateName: string;
    coverImage: string | null;
  }): Promise<void> {
    try {
      // 1. OneID 反查：小程序用户关联的企微客户
      const contact = await this.prisma.contact.findFirst({
        where: { userId: input.userId, externalUserId: { not: null } },
        orderBy: { lastActiveAt: 'desc' },
        select: { id: true, externalUserId: true },
      });
      if (!contact?.externalUserId) {
        this.logger.log(
          `KF 发券通知跳过：用户 ${input.userId} 无关联企微客户，留 PENDING（grant=${input.grantId}）`,
        );
        return;
      }

      // 2. 48h 窗口判定：任一 KF 会话内 48h 有客户交互（origin=CUSTOMER 消息）
      const session = await this.prisma.conversationSession.findFirst({
        where: {
          contactId: contact.id,
          channel: 'WECHAT_KF',
          openKfId: { not: null },
          messages: {
            some: {
              origin: 'CUSTOMER',
              sendTime: { gte: new Date(Date.now() - KF_WINDOW_MS) },
            },
          },
        },
        orderBy: { lastActiveAt: 'desc' },
        select: { openKfId: true },
      });
      if (!session?.openKfId) {
        this.logger.log(
          `KF 发券通知跳过：contact=${contact.id} 不在 48h 交互窗口，留 PENDING 待弹窗承接（grant=${input.grantId}）`,
        );
        return;
      }

      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，KF 发券通知跳过');
        return;
      }

      // 3. 卡片封面 → 临时素材（miniprogram 卡必带 thumb_media_id；失败走整体降级）
      const accessToken = await this.wecomApi.getAccessToken(
        this.settings.get('WX_WORK_CORP_ID') ?? '',
        this.settings.get('WX_WORK_KF_SECRET') ?? '',
      );
      const coverUrl = resolveCardCoverUrl(input.coverImage, resolveServerUrl(this.settings));
      const resp = await fetch(coverUrl);
      if (!resp.ok) throw new Error(`通知卡片封面拉取失败 HTTP ${resp.status}`);
      const buffer = Buffer.from(await resp.arrayBuffer());
      const { media_id: thumbMediaId } = await this.wecomApi.uploadTempImage(
        accessToken,
        buffer,
        'grant-card.png',
      );

      // 4. KF send_msg miniprogram 卡片（pagepath 需 .html 后缀）
      const result = await this.wecomApi.sendKfMessage(accessToken, {
        touser: contact.externalUserId,
        open_kfid: session.openKfId,
        msgtype: 'miniprogram',
        miniprogram: {
          appid,
          title: `专属好礼：${input.templateName}`,
          thumb_media_id: thumbMediaId,
          pagepath: `pages/coupon/redeem.html?token=${input.couponToken}`,
        },
      });
      if (result?.errcode !== 0) {
        throw new Error(`KF send_msg 失败: ${result?.errmsg} (errcode: ${result?.errcode})`);
      }

      // 5. 触达回执（CLAIMED 竞态不覆盖）
      await this.prisma.couponGrant.updateMany({
        where: { id: input.grantId, touchStatus: { not: 'CLAIMED' } },
        data: { touchStatus: 'NOTIFIED', notifiedAt: new Date() },
      });
      this.logger.log(
        `KF 发券通知已送达 grant=${input.grantId} contact=${contact.id} kf=${session.openKfId}`,
      );
    } catch (err) {
      // 降级红线：通知失败不影响发放，留 PENDING 待弹窗承接
      this.logger.warn(
        `营销发券 KF 通知失败（降级留 PENDING）grant=${input.grantId}: ${(err as Error).message}`,
      );
    }
  }
}
