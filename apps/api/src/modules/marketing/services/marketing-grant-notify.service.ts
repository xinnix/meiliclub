import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { WechatService } from '../../wechat/wechat.service';
import { RedisService } from '../../../shared/services/redis.service';
import { resolveServerUrl } from '../../../shared/utils/file-url';
import { resolveCardCoverUrl } from '../../../shared/utils/wecom-card';

/** KF 主动触达窗口：用户 48h 内与 KF 有交互才可 send_msg（微信规则，口径同 enter-welcome） */
const KF_WINDOW_MS = 48 * 60 * 60 * 1000;

/** 订阅消息落地页：券包页（KF 卡片直达 redeem「领取+使用」，订阅消息直达券包承接待领） */
const SUBSCRIBE_PAGE = 'pages/coupons/index';

/** 微信 thing 模板字段 20 字符上限 */
const THING_VALUE_MAX_LEN = 20;

/** 站外通知入参（发放单 + 券摘要；expireAt 供订阅消息 time2 到期日期） */
export interface GrantNotifyInput {
  grantId: string;
  userId: string;
  couponToken: string;
  templateName: string;
  coverImage: string | null;
  expireAt: Date;
}

/** yyyy-MM-dd（微信 date 类型模板字段，+08:00 口径，同 wechat.service formatRfc3339Cst 风格） */
function formatDateCst(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const cst = new Date(date.getTime() + 8 * 3600 * 1000);
  return `${cst.getUTCFullYear()}-${pad(cst.getUTCMonth() + 1)}-${pad(cst.getUTCDate())}`;
}

/**
 * 营销发券站外通知（item 35 + 二期 item 43，best-effort）：双通道按优先级降级——
 * ① KF 通道（命中优先，逻辑不变）：查用户关联企微客户是否在 48h 交互窗口内，在窗口
 *    内发 KF send_msg 小程序卡片（pagepath 直达 redeem 页，点击即「领取+使用」）；
 * ② 订阅消息兜底（二期）：KF 未命中/失败 → User.openid + 订阅模板
 *    （settings SUBSCRIBE_TMPL_COUPON，未配置=静默跳过），page 直达券包页。
 * 任一通道成功置发放单 NOTIFIED；全部失败/未配置/无 openid 一律静默留 PENDING
 * （进站弹窗自然承接），绝不影响发放主链路。
 *
 * 依赖图说明：本服务是 marketing 模块唯一的消息出口，经局部声明 WecomApiService/
 * WechatService（不 import WecomModule/WechatKfModule/WechatModule，先例
 * AgentResolverService）；2026-12-10 owner 拍板 GRANT_COUPON 允许窗口内自动卡片
 * （原「不外发任何消息」红线仅 SUGGEST_COUPON 保留）。
 */
@Injectable()
export class MarketingGrantNotifyService {
  private readonly logger = new Logger(MarketingGrantNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly wechat: WechatService,
  ) {}

  async notifyGrant(input: GrantNotifyInput): Promise<void> {
    // 1. KF 通道（48h 窗口内优先）：命中即送达回执
    if (await this.tryNotifyViaKf(input)) return;
    // 2. 订阅消息兜底：KF 未命中/失败 → openid + 订阅模板，成功回执，失败留 PENDING
    await this.tryNotifyViaSubscribe(input);
  }

  /** KF 通道：成功返回 true；无客户/不在窗口/任何失败返回 false（不抛错） */
  private async tryNotifyViaKf(input: GrantNotifyInput): Promise<boolean> {
    try {
      // 1. OneID 反查：小程序用户关联的企微客户
      const contact = await this.prisma.contact.findFirst({
        where: { userId: input.userId, externalUserId: { not: null } },
        orderBy: { lastActiveAt: 'desc' },
        select: { id: true, externalUserId: true },
      });
      if (!contact?.externalUserId) {
        this.logger.log(
          `KF 发券通知跳过：用户 ${input.userId} 无关联企微客户（grant=${input.grantId}）`,
        );
        return false;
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
          `KF 发券通知跳过：contact=${contact.id} 不在 48h 交互窗口（grant=${input.grantId}）`,
        );
        return false;
      }

      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，KF 发券通知跳过');
        return false;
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
      await this.markNotified(input.grantId);
      this.logger.log(
        `KF 发券通知已送达 grant=${input.grantId} contact=${contact.id} kf=${session.openKfId}`,
      );
      return true;
    } catch (err) {
      // 降级红线：通知失败不抛错，交给订阅消息兜底
      this.logger.warn(
        `营销发券 KF 通知失败（降级）grant=${input.grantId}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /** 订阅消息兜底：模板未配置/无 openid/发送失败一律静默留 PENDING（弹窗承接），不抛错 */
  private async tryNotifyViaSubscribe(input: GrantNotifyInput): Promise<void> {
    try {
      const tmplId = this.settings.get('SUBSCRIBE_TMPL_COUPON') ?? '';
      if (!tmplId) {
        this.logger.log(
          `订阅消息跳过：SUBSCRIBE_TMPL_COUPON 未配置，留 PENDING 待弹窗承接（grant=${input.grantId}）`,
        );
        return;
      }
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
        select: { openid: true },
      });
      if (!user?.openid) {
        this.logger.log(
          `订阅消息跳过：用户 ${input.userId} 无 openid，留 PENDING 待弹窗承接（grant=${input.grantId}）`,
        );
        return;
      }
      const result = await this.wechat.sendSubscribeMessage(
        user.openid,
        tmplId,
        {
          thing1: { value: input.templateName.slice(0, THING_VALUE_MAX_LEN) },
          time2: { value: formatDateCst(input.expireAt) },
        },
        SUBSCRIBE_PAGE,
      );
      if (!result.ok) {
        this.logger.warn(
          `订阅消息发送未成功（降级留 PENDING）grant=${input.grantId}: ${result.errcode} ${result.errmsg ?? ''}`,
        );
        return;
      }
      await this.markNotified(input.grantId);
      this.logger.log(`订阅消息已送达 grant=${input.grantId} user=${input.userId}`);
    } catch (err) {
      // 降级红线：通知失败不影响发放，留 PENDING 待弹窗承接
      this.logger.warn(
        `营销发券订阅消息失败（降级留 PENDING）grant=${input.grantId}: ${(err as Error).message}`,
      );
    }
  }

  /** 触达回执（CLAIMED 竞态不覆盖） */
  private async markNotified(grantId: string): Promise<void> {
    await this.prisma.couponGrant.updateMany({
      where: { id: grantId, touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: new Date() },
    });
  }
}
