import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';
import { resolveCardCoverUrl } from '../../../shared/utils/wecom-card';
import { resolveServerUrl } from '../../../shared/utils/file-url';

/** 新客欢迎福利发放结果（活码绑定的兑换卡） */
export interface WelcomeBenefit {
  couponId: string;
  couponToken: string;
  templateName: string;
  productName: string;
  /** 欢迎语小程序卡片参数；缩略图上传失败为 null（降级纯文本欢迎语） */
  card: { appid: string; title: string; picMediaId: string; page: string } | null;
}

const TOKEN_RETRY_LIMIT = 3;

/**
 * 加好友欢迎福利（F8 活码 × F13 营销策略钩子 × 全局默认兜底）：
 * 策略解析两分支——活码绑定 MarketingStrategy（SUGGEST_COUPON）优先（扫码添加）；
 * 无活码归因（扫销售名片/搜索等直加）走「全局默认福利策略」（isWelcomeDefault，同刻仅一条）。
 * 发放资格与「新老客」无关：仅 welcomeSentAt 幂等闸门（每 Contact 至多一次）。
 * 券 token 写 Contact.metadata.welcomeCouponToken，欢迎语带小程序卡片直达兑换页。
 *
 * 策略是福利配置源（券/积分统一在策略配置，渠道引用策略）；发放由欢迎流程同步执行——
 * 被活码绑定或标记为全局默认的策略不再走引擎事件匹配（防双发，
 * 见 MarketingStrategyService.listEnabledByEventType；引擎侧另有竞合防线防双份券）。
 * 发放挂在 welcome-message 流程内（claim 之后调用）：欢迎语是券到达客户的唯一通道，
 * welcome_msg 场景未启用则整个欢迎流程（含福利）不执行；welcome_code 缺失（如删好友重加）
 * 整链路自然不发。兑换走既有 Coupon 链路（pages/coupon/redeem），与侧边栏人工发卡共用模板池。
 */
@Injectable()
export class WelcomeBenefitService {
  private readonly logger = new Logger(WelcomeBenefitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  /**
   * 发放加好友欢迎福利；不满足条件静默返回 null（原因写 metadata）。
   * meta 由调用方持有引用：此处写回的 benefit 字段在后续 patchStatus 中一并保留。
   * 发放资格与小程序绑定状态无关（老客同样发放），仅由 welcomeSentAt 幂等闸门控制。
   */
  async issueForContact(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    /** 归属销售企微 userid（直加场景发放来源审计） */
    ownerWecomUserid?: string;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, ownerWecomUserid } = params;
    try {
      const resolved = await this.resolveStrategy(contactId, meta);
      if (!resolved.strategy) return null;
      const { strategy, liveCodeState } = resolved;

      // 策略为福利配置源（F13）：仅 SUGGEST_COUPON 可挂欢迎流程——
      // GRANT_POINTS 硬约束挂 USER，加好友时点 OneID 未归并无 User 落点（admin 表单同此约束）
      if (strategy.action !== 'SUGGEST_COUPON' || !strategy.couponTemplateId) {
        await this.patchSkip(contactId, meta, '欢迎福利暂仅支持兑换卡策略');
        return null;
      }

      const template = strategy.couponTemplate;
      if (!template || template.status !== 'ACTIVE' || template.deletedAt) {
        await this.patchSkip(contactId, meta, '福利模板不存在或未启用');
        return null;
      }
      if (!template.product || template.product.status !== 'ACTIVE') {
        await this.patchSkip(contactId, meta, '福利绑定商品已下架');
        return null;
      }
      if (template.totalCount != null) {
        const issued = await this.prisma.coupon.count({ where: { templateId: template.id } });
        if (issued >= template.totalCount) {
          await this.patchSkip(contactId, meta, '福利已达发放上限');
          return null;
        }
      }

      const coupon = await this.createWithRetry({
        templateId: template.id,
        contactId,
        expireAt: new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000),
        // 渠道自动发放无「发卡销售」：标记来源（livecode:{state} / welcome_default:{企微userid}；仅审计无查询消费点）
        issuedByMemberUserid: liveCodeState
          ? `livecode:${liveCodeState}`
          : `welcome_default:${ownerWecomUserid ?? 'direct'}`,
      });

      Object.assign(meta, {
        welcomeBenefitStatus: 'ISSUED',
        welcomeStrategyId: strategy.id,
        welcomeCouponId: coupon.id,
        welcomeCouponToken: coupon.token,
      });
      await this.prisma.contact
        .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
        .catch((err: Error) =>
          this.logger.warn(`福利状态回写失败 contact=${contactId}: ${err.message}`),
        );
      this.logger.log(
        `欢迎福利发放: 来源=${liveCodeState ? `livecode:${liveCodeState}` : 'welcome_default'} strategy=${strategy.name} template=${template.name} contact=${contactId} token=${coupon.token.slice(0, 8)}...`,
      );

      return {
        couponId: coupon.id,
        couponToken: coupon.token,
        templateName: template.name,
        productName: template.product?.name ?? template.name,
        card: await this.buildCard(
          corpId,
          coupon.token,
          template.product?.coverImage,
          template.product?.name,
        ),
      };
    } catch (err: any) {
      this.logger.warn(`欢迎福利发放异常（降级，不影响欢迎语）: ${err.message}`);
      return null;
    }
  }

  /**
   * 福利策略解析：活码绑定优先（扫码添加）；无活码归因走全局默认策略（isWelcomeDefault，
   * 直加场景兜底）。返回 null 策略 = 不发放：活码未绑福利为常态静默；全局默认缺失时 patchSkip。
   */
  private async resolveStrategy(
    contactId: string,
    meta: Record<string, any>,
  ): Promise<{ strategy: any; liveCodeState?: string }> {
    const strategyInclude = {
      couponTemplate: {
        include: { product: { select: { name: true, coverImage: true, status: true } } },
      },
    } as const;
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { state: true, welcomeStrategyId: true },
      });
      if (!liveCode?.welcomeStrategyId) return { strategy: null };
      const strategy = await this.prisma.marketingStrategy.findFirst({
        where: { id: liveCode.welcomeStrategyId, status: 'ENABLED', deletedAt: null },
        include: strategyInclude,
      });
      if (!strategy) {
        await this.patchSkip(contactId, meta, '福利策略不存在或未启用');
        return { strategy: null };
      }
      return { strategy, liveCodeState: liveCode.state };
    }
    const strategy = await this.prisma.marketingStrategy.findFirst({
      where: { isWelcomeDefault: true, status: 'ENABLED', deletedAt: null },
      include: strategyInclude,
    });
    if (!strategy) {
      await this.patchSkip(contactId, meta, '未配置全局默认欢迎福利策略');
      return { strategy: null };
    }
    return { strategy };
  }

  /** 欢迎语小程序卡片：上传缩略图临时素材（失败降级 null → 纯文本欢迎语） */
  private async buildCard(
    corpId: string,
    couponToken: string,
    coverImage: string | null | undefined,
    productName?: string,
  ): Promise<WelcomeBenefit['card']> {
    try {
      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，欢迎福利降级纯文本');
        return null;
      }
      const coverUrl = resolveCardCoverUrl(coverImage ?? null, resolveServerUrl(this.settings));
      const resp = await fetch(coverUrl);
      if (!resp.ok) throw new Error(`封面图拉取失败 HTTP ${resp.status}`);
      const buffer = Buffer.from(await resp.arrayBuffer());

      const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
      const accessToken = await this.wecomApi.getAccessToken(corpId, secret);
      const { media_id: picMediaId } = await this.wecomApi.uploadTempImage(
        accessToken,
        buffer,
        'welcome-card.png',
      );
      return {
        appid,
        title: `专属好礼：${productName || '新人福利'}`,
        picMediaId,
        page: `pages/coupon/redeem.html?token=${couponToken}`,
      };
    } catch (err: any) {
      this.logger.warn(`福利卡片组装失败（降级纯文本）: ${err.message}`);
      return null;
    }
  }

  private async patchSkip(
    contactId: string,
    meta: Record<string, any>,
    reason: string,
  ): Promise<void> {
    Object.assign(meta, { welcomeBenefitStatus: 'SKIPPED', welcomeBenefitSkipReason: reason });
    await this.prisma.contact
      .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
      .catch((err: Error) =>
        this.logger.warn(`福利跳过状态回写失败 contact=${contactId}: ${err.message}`),
      );
  }

  /** token 唯一冲突时重新生成重试（镜像 SidebarCouponService 模式） */
  private async createWithRetry(data: {
    templateId: string;
    contactId: string;
    expireAt: Date;
    issuedByMemberUserid: string;
  }) {
    let lastErr: unknown;
    for (let i = 0; i < TOKEN_RETRY_LIMIT; i++) {
      try {
        return await this.prisma.coupon.create({
          data: { ...data, token: randomBytes(16).toString('hex') },
        });
      } catch (e: any) {
        // P2002: unique constraint（token 撞车，重试）
        if (e?.code === 'P2002') {
          lastErr = e;
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }
}
