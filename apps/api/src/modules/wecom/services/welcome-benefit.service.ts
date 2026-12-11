import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  parseWelcomeCardConfig,
  type WelcomeCardConfig,
  type WelcomeCardKind,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';
import { resolveCardCoverUrl } from '../../../shared/utils/wecom-card';
import { resolveServerUrl } from '../../../shared/utils/file-url';

/** 欢迎语发放结果（卡型分派后）：NONE=纯文本无卡；kind 非 NONE 而 card=null = 素材降级纯文本 */
export interface WelcomeBenefit {
  kind: WelcomeCardKind;
  /** 欢迎语小程序卡片；null=纯文本欢迎语（无卡/降级/上传失败） */
  card: { appid: string; title: string; picMediaId: string; page: string } | null;
  /** 文案自然提及的商品名（券福利商品或商品卡商品） */
  productName?: string;
}

/** SystemSetting key：全局默认卡型（JSON，同 WelcomeCardConfigSchema；缺失=沿用券策略现状） */
export const WELCOME_DEFAULT_CARD_KEY = 'WELCOME_DEFAULT_CARD';
/** SystemSetting key：测肤卡封面（缺省内置默认封面） */
export const WELCOME_SKIN_COVER_URL_KEY = 'WELCOME_SKIN_CARD_COVER_URL';
const SKIN_CARD_DEFAULT_TITLE = '免费测测你的肤质';
const SKIN_CARD_PAGE = 'pages/skin/index.html';

const TOKEN_RETRY_LIMIT = 3;

/**
 * 加好友欢迎福利与卡型分派（F8 活码 × F13 营销策略钩子 × 全局默认兜底）：
 * 卡型解析——活码绑定优先（扫码添加读 welcomeCard）；无活码归因（扫销售名片/搜索等直加）
 * 读全局默认 SystemSetting WELCOME_DEFAULT_CARD。
 * 未配置一律沿用现状（拍板 2026-12-11）：活码有绑定策略 → 券卡、无 → 无卡；
 * 全局 isWelcomeDefault 策略存在 → 券卡、无 → 无卡；显式配置（含 NONE）才覆盖。
 *
 * COUPON 走既有券链路零改动（券/积分统一在策略配置，渠道引用策略；发放由欢迎流程同步执行——
 * 被活码绑定或标记为全局默认的策略不再走引擎事件匹配（防双发，
 * 见 MarketingStrategyService.listEnabledByEventType；引擎侧另有竞合防线防双份券）。
 * 发放挂在 welcome-message 流程内（claim 之后调用）：欢迎语是券到达客户的唯一通道，
 * welcome_msg 场景未启用则整个欢迎流程（含福利）不执行；welcome_code 缺失（如删好友重加）
 * 整链路自然不发。兑换走既有 Coupon 链路（pages/coupon/redeem），与侧边栏人工发卡共用模板池。
 *
 * 发放资格与「新老客」无关：仅 welcomeSentAt 幂等闸门（每 Contact 至多一次）。
 * 券 token 写 Contact.metadata.welcomeCouponToken；SKIPPED 原因写 metadata（patchSkip）。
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
   * 发放加好友欢迎福利/组装卡片；不满足条件返回 null 或 kind=NONE（原因写 metadata）。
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
      const plan = await this.resolveCardPlan(meta);
      if (plan.config) {
        switch (plan.config.kind) {
          case 'NONE':
            return { kind: 'NONE', card: null };
          case 'PRODUCT':
            return await this.issueProductCard({ corpId, contactId, meta, config: plan.config });
          case 'SKIN':
            return await this.issueSkinCard(corpId, plan.config);
          case 'COUPON':
            return await this.issueCoupon({ corpId, contactId, meta, ownerWecomUserid, plan });
        }
      }
      // 未配置沿用现状：活码无绑定策略（或活码行已删）为常态静默；直加走全局默认策略解析
      if (plan.viaLiveCode && !plan.liveCode?.welcomeStrategyId) return null;
      return await this.issueCoupon({ corpId, contactId, meta, ownerWecomUserid, plan });
    } catch (err: any) {
      this.logger.warn(`欢迎福利发放异常（降级，不影响欢迎语）: ${err.message}`);
      return null;
    }
  }

  /**
   * 卡型解析：活码 welcomeCard / 全局 WELCOME_DEFAULT_CARD 显式配置优先；
   * 解析失败（坏 JSON/坏值）按未配置处理。liveCode 供券策略解析复用（state 来源审计 + 策略 id）。
   */
  private async resolveCardPlan(meta: Record<string, any>): Promise<{
    viaLiveCode: boolean;
    liveCode: { state: string; welcomeStrategyId: string | null } | null;
    config: WelcomeCardConfig | null;
  }> {
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { state: true, welcomeStrategyId: true, welcomeCard: true },
      });
      return {
        viaLiveCode: true,
        liveCode: liveCode
          ? { state: liveCode.state, welcomeStrategyId: liveCode.welcomeStrategyId }
          : null,
        config: liveCode ? parseWelcomeCardConfig(liveCode.welcomeCard) : null,
      };
    }
    return {
      viaLiveCode: false,
      liveCode: null,
      config: parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY)),
    };
  }

  /** 券卡：既有链路（策略解析、发券、上限、防双发、审计全在策略侧），零语义改动 */
  private async issueCoupon(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    ownerWecomUserid?: string;
    plan: Awaited<ReturnType<WelcomeBenefitService['resolveCardPlan']>>;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, ownerWecomUserid, plan } = params;
    const resolved = await this.resolveStrategy(contactId, meta, plan);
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

    const productName = template.product?.name ?? template.name;
    const config = plan.config?.kind === 'COUPON' ? plan.config : null;
    return {
      kind: 'COUPON',
      productName,
      card: await this.buildCard(corpId, {
        title: config?.title ?? `专属好礼：${productName || '新人福利'}`,
        coverImage: template.product?.coverImage,
        page: `pages/coupon/redeem.html?token=${coupon.token}`,
      }),
    };
  }

  /** 商品卡：发放时校验商品存在且 ACTIVE（缺失/下架降级纯文本，patchSkip 记因） */
  private async issueProductCard(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    config: WelcomeCardConfig;
  }): Promise<WelcomeBenefit> {
    const { corpId, contactId, meta, config } = params;
    try {
      const product = await this.prisma.product.findUnique({
        where: { id: config.productId! },
        select: { name: true, coverImage: true, status: true },
      });
      if (!product || product.status !== 'ACTIVE') {
        await this.patchSkip(contactId, meta, '欢迎商品不存在或已下架');
        return { kind: 'NONE', card: null };
      }
      const card = await this.buildCard(corpId, {
        title: config.title || product.name,
        coverImage: product.coverImage,
        page: `pages/product/detail.html?id=${config.productId}`,
      });
      if (!card) return { kind: 'NONE', card: null };
      return { kind: 'PRODUCT', card, productName: product.name };
    } catch (err: any) {
      this.logger.warn(`商品卡组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /** 测肤卡：封面走 WELCOME_SKIN_CARD_COVER_URL（缺省内置默认封面），页面直指测肤 tab */
  private async issueSkinCard(corpId: string, config: WelcomeCardConfig): Promise<WelcomeBenefit> {
    try {
      const card = await this.buildCard(corpId, {
        title: config.title || SKIN_CARD_DEFAULT_TITLE,
        coverImage: this.settings.get(WELCOME_SKIN_COVER_URL_KEY) ?? null,
        page: SKIN_CARD_PAGE,
      });
      if (!card) return { kind: 'NONE', card: null };
      return { kind: 'SKIN', card };
    } catch (err: any) {
      this.logger.warn(`测肤卡组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /**
   * 福利策略解析：活码绑定优先（扫码添加）；无活码归因走全局默认策略（isWelcomeDefault，
   * 直加场景兜底）。返回 null 策略 = 不发放：活码未绑福利为常态静默；全局默认缺失时 patchSkip。
   */
  private async resolveStrategy(
    contactId: string,
    meta: Record<string, any>,
    plan: Awaited<ReturnType<WelcomeBenefitService['resolveCardPlan']>>,
  ): Promise<{ strategy: any; liveCodeState?: string }> {
    const strategyInclude = {
      couponTemplate: {
        include: { product: { select: { name: true, coverImage: true, status: true } } },
      },
    } as const;
    if (plan.viaLiveCode) {
      if (!plan.liveCode?.welcomeStrategyId) return { strategy: null };
      const strategy = await this.prisma.marketingStrategy.findFirst({
        where: { id: plan.liveCode.welcomeStrategyId, status: 'ENABLED', deletedAt: null },
        include: strategyInclude,
      });
      if (!strategy) {
        await this.patchSkip(contactId, meta, '福利策略不存在或未启用');
        return { strategy: null };
      }
      return { strategy, liveCodeState: plan.liveCode.state };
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

  /** 欢迎语小程序卡片：上传封面临时素材（失败降级 null → 纯文本欢迎语）；title 按企微 ≤64 字节截断 */
  private async buildCard(
    corpId: string,
    params: { title: string; coverImage?: string | null; page: string },
  ): Promise<WelcomeBenefit['card']> {
    try {
      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，欢迎卡降级纯文本');
        return null;
      }
      const coverUrl = resolveCardCoverUrl(
        params.coverImage ?? null,
        resolveServerUrl(this.settings),
      );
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
        title: truncateUtf8Bytes(params.title, 64),
        picMediaId,
        page: params.page,
      };
    } catch (err: any) {
      this.logger.warn(`欢迎卡片组装失败（降级纯文本）: ${err.message}`);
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

/** 企微卡标题 ≤64 字节（UTF-8）；按字节预算截断，不劈开多字节字符 */
export function truncateUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let out = '';
  let used = 0;
  for (const ch of input) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (used + b > maxBytes) break;
    out += ch;
    used += b;
  }
  return out;
}
