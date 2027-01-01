import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@meiliclub/database';
import {
  WELCOME_SCENE_TEMPLATES_KEY,
  parseWelcomeCardConfig,
  parseWelcomeScene,
  parseWelcomeSceneTemplates,
  resolveWelcomeTemplate,
  type WelcomeCardConfig,
  type WelcomeCardKind,
  type WelcomeScene,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';
import { RedisService } from '../../../shared/services/redis.service';
import { getDefaultCardCoverUrl, resolveCardCoverUrl } from '../../../shared/utils/wecom-card';
import { detectImageFormat } from '../../../shared/utils/image-format';
import { resolveServerUrl } from '../../../shared/utils/file-url';

/** 欢迎语发放结果（卡型分派后）：NONE=纯文本无卡；kind 非 NONE 而 card=null = 素材降级纯文本 */
export interface WelcomeBenefit {
  kind: WelcomeCardKind;
  /** 欢迎语小程序卡片；null=纯文本欢迎语（无卡/降级/上传失败） */
  card: { appid: string; title: string; picMediaId: string; page: string } | null;
  /** 文案自然提及的商品名（券福利商品或商品卡商品） */
  productName?: string;
}

/** SystemSetting key：全局默认卡型（JSON，同 WelcomeCardConfigSchema；缺失=纯文本无卡） */
export const WELCOME_DEFAULT_CARD_KEY = 'WELCOME_DEFAULT_CARD';
/** SystemSetting key：测肤卡封面（缺省内置默认封面） */
export const WELCOME_SKIN_COVER_URL_KEY = 'WELCOME_SKIN_CARD_COVER_URL';
const SKIN_CARD_DEFAULT_TITLE = '免费测测你的肤质';
const SKIN_CARD_PAGE = 'pages/skin/index.html';

const TOKEN_RETRY_LIMIT = 3;
/** 封面图拉取超时（ms）：避免源站挂起拖爆欢迎语 20s 窗口 */
const CARD_FETCH_TIMEOUT_MS = 5_000;
/** 新人礼卡片封面企微 media_id 缓存 TTL：企微 3 天有效，缓存 2.5 天 */
const WELCOME_GIFT_MEDIA_CACHE_TTL_MS = 2.5 * 24 * 60 * 60 * 1000;

/** 封面下载校验结果（结构化便于降级日志定位 coverUrl/status/content-type/字节数） */
interface CoverFetchResult {
  ok: boolean;
  url: string;
  status?: number;
  contentType?: string;
  bytes?: number;
  buffer?: Buffer;
  reason?: string;
}

/**
 * 加好友欢迎福利与卡型分派（单一配置入口「加好友欢迎语」）：
 * 卡型解析——活码 welcomeCard 显式配置优先（扫码添加）；活码未配置（null）或直加（扫销售名片/搜索等）
 * 读全局默认 SystemSetting WELCOME_DEFAULT_CARD；全局默认未配置 → 纯文本无卡。
 * 券卡直接按 WelcomeCardConfig.couponTemplateId 读 CouponTemplate 发券，不再依赖 MarketingStrategy。
 *
 * 发放挂在 welcome-message 流程内（claim 之后调用）：欢迎语是券到达客户的唯一通道，
 * welcome_msg 场景未启用则整个欢迎流程（含福利）不执行；welcome_code 缺失（如删好友重加）
 * 整链路自然不发。兑换走既有 Coupon 链路（pages/coupon/redeem），与侧边栏人工发卡共用模板池。
 *
 * 欢迎券发放幂等：同一 Contact（同一微信好友）终身只发一张欢迎券。
 * 优先按 Contact.metadata 的 welcomeCouponToken / welcomeCouponId / welcomeBenefitStatus=ISSUED 判定，
 * 兜底按 Coupon(contactId + issuedByMemberUserid 为 welcome_default:/livecode: 来源) 查库；
 * 已发过则不再建券、不覆盖 metadata、返回纯文本无卡（删好友重加 / FAILED 重试均不会重复发券）。
 * 券 token 写 Contact.metadata.welcomeCouponToken；SKIPPED 原因写 metadata（patchSkip）。
 */
@Injectable()
export class WelcomeBenefitService {
  private readonly logger = new Logger(WelcomeBenefitService.name);
  /** 同进程并发去重：防止同一 Contact 并发进入发券流程导致重复建券 */
  private readonly couponInFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /**
   * 发放加好友欢迎福利/组装卡片；不满足条件返回 null 或 kind=NONE（原因写 metadata）。
   * meta 由调用方持有引用：此处写回的 benefit 字段在后续 patchStatus 中一并保留。
   * 发放资格与小程序绑定状态无关（老客同样发放）；券按 Contact 终身幂等（见 issueCoupon），
   * 欢迎语发送本身仍由 welcomeStatus=SENT 闸门控制。
   */
  async issueForContact(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    /** 归属销售企微 userid（直加场景发放来源审计） */
    ownerWecomUserid?: string;
    /** 时间预算截止点（epoch ms，来自欢迎语看门狗；到达后跳过卡构建，避免拖过 20s 窗口） */
    deadlineAt?: number;
    /** 欢迎语场景（缺省读 meta.welcomeScene，再兜底 DEFAULT） */
    scene?: WelcomeScene;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, ownerWecomUserid, deadlineAt } = params;
    const scene = parseWelcomeScene(params.scene ?? meta.welcomeScene);
    try {
      if (deadlineAt && Date.now() >= deadlineAt) {
        await this.patchSkip(contactId, meta, '欢迎福利跳过：耗时预算不足（优先发送文字欢迎语）');
        return null;
      }
      const plan = await this.resolveCardPlan(meta, scene);
      // 无卡型配置（活码未覆盖且全局默认缺失）→ 纯文本无卡，常态静默不产 SKIPPED
      if (!plan.config) return null;
      switch (plan.config.kind) {
        case 'NONE':
          return { kind: 'NONE', card: null };
        case 'WELCOME_GIFT':
          return await this.issueWelcomeGiftCard({
            corpId,
            contactId,
            meta,
            config: plan.config,
            deadlineAt,
          });
        case 'PRODUCT':
          return await this.issueProductCard({
            corpId,
            contactId,
            meta,
            config: plan.config,
            deadlineAt,
          });
        case 'SKIN':
          return await this.issueSkinCard(corpId, plan.config, deadlineAt);
        case 'COUPON':
          return await this.issueCoupon({
            corpId,
            contactId,
            meta,
            ownerWecomUserid,
            config: plan.config,
            plan,
            deadlineAt,
            scene,
          });
      }
    } catch (err: any) {
      this.logger.warn(`欢迎福利发放异常（降级，不影响欢迎语）: ${err.message}`);
      return null;
    }
  }

  /**
   * 卡型解析：活码 welcomeCard 显式配置优先；活码未配置/行不存在/直加 →
   * 场景模板 card（WELCOME_SCENE_TEMPLATES[scene]）→ 全局默认 WELCOME_DEFAULT_CARD。
   * 解析失败（坏 JSON/坏值）按未配置处理。
   */
  private async resolveCardPlan(
    meta: Record<string, any>,
    scene: WelcomeScene = 'DEFAULT',
  ): Promise<{
    viaLiveCode: boolean;
    liveCode: { state: string } | null;
    config: WelcomeCardConfig | null;
  }> {
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { state: true, welcomeCard: true },
      });
      if (liveCode) {
        const override = parseWelcomeCardConfig(liveCode.welcomeCard);
        return {
          viaLiveCode: true,
          liveCode: { state: liveCode.state },
          config: override ?? this.resolveSceneCard(scene),
        };
      }
    }
    return {
      viaLiveCode: false,
      liveCode: null,
      config: this.resolveSceneCard(scene),
    };
  }

  private resolveGlobalDefaultCard(): WelcomeCardConfig | null {
    return parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY));
  }

  /** 场景卡逐字段回落：场景模板 card → 全局默认卡（card=null/未配置均回落） */
  private resolveSceneCard(scene: WelcomeScene): WelcomeCardConfig | null {
    const templates = parseWelcomeSceneTemplates(this.settings.get(WELCOME_SCENE_TEMPLATES_KEY));
    return resolveWelcomeTemplate(scene, templates, {
      text: null,
      card: this.resolveGlobalDefaultCard(),
    }).card;
  }

  /** 券卡：按 WelcomeCardConfig.couponTemplateId 读 CouponTemplate 发券（上限/审计沿用原链路） */
  private async issueCoupon(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    ownerWecomUserid?: string;
    config: WelcomeCardConfig;
    plan: Awaited<ReturnType<WelcomeBenefitService['resolveCardPlan']>>;
    deadlineAt?: number;
    scene: WelcomeScene;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, ownerWecomUserid, config, plan, deadlineAt, scene } = params;
    if (deadlineAt && Date.now() >= deadlineAt) {
      await this.patchSkip(contactId, meta, '欢迎福利跳过：耗时预算不足（优先发送文字欢迎语）');
      return null;
    }
    const inFlightKey = `${contactId}:${scene}`;
    if (this.couponInFlight.has(inFlightKey)) {
      this.logger.warn(`欢迎券发放中，跳过并发重复发放: contact=${contactId} scene=${scene}`);
      return null;
    }
    this.couponInFlight.add(inFlightKey);
    try {
      // 幂等闸门：按场景维度隔离（同一 Contact 同场景终身只发一张欢迎券；不同场景可各发一张）。
      // 兼容旧记录（无 welcomeSceneCoupons 时按旧顶层 welcomeCoupon* 视为已发，老客不重发）。
      // 删好友重加会清 welcomeStatus 但保留欢迎券字段；FAILED 重试也会再次进入本方法。
      const record = this.getSceneCouponRecord(meta, scene);
      if (record) {
        // 旧版本先建券再 buildCard：素材失败会留下「券已发但无卡」且被闸门终身锁死纯文本。
        // 未成功出过卡（无 cardAt）的已发券记录允许复用原 token 重新出卡（不重复发券）；
        // 已成功出过卡的保持原口径直接跳过（删好友重加不再重复推卡）。
        if (!record.token || record.cardAt) {
          this.logger.log(
            `欢迎券已发放，跳过重复发放（metadata）: contact=${contactId} scene=${scene}`,
          );
          return null;
        }
        return await this.rebuildCardForIssuedCoupon({
          corpId,
          contactId,
          meta,
          config,
          deadlineAt,
          scene,
          token: record.token,
        });
      }
      // 兜底查 DB：metadata 回写失败/缺失时，按 Contact + 场景来源标识识别已发过
      const existing = await this.prisma.coupon.findFirst({
        where: {
          contactId,
          OR: this.buildDbIssuedOr(scene),
        },
        select: { id: true },
      });
      if (existing) {
        this.logger.log(
          `欢迎券已发放，跳过重复发放（DB）: contact=${contactId} scene=${scene} coupon=${existing.id}`,
        );
        return null;
      }
      const template = await this.prisma.couponTemplate.findUnique({
        where: { id: config.couponTemplateId! },
        include: { product: { select: { name: true, coverImage: true, status: true } } },
      });
      if (!template || template.status !== 'ACTIVE' || template.deletedAt) {
        await this.patchSkip(contactId, meta, '福利模板不存在或未启用');
        return null;
      }
      if (template.kind !== 'REDEEM') {
        await this.patchSkip(contactId, meta, '旧单券卡仅支持兑换卡模板，请改用新人礼卡片');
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
      if (deadlineAt && Date.now() >= deadlineAt) {
        await this.patchSkip(contactId, meta, '欢迎福利跳过：耗时预算不足（优先发送文字欢迎语）');
        return null;
      }

      const liveCodeState = plan.viaLiveCode ? plan.liveCode?.state : undefined;
      const source = this.buildCouponSource(scene, liveCodeState, ownerWecomUserid);
      const productName = template.product?.name ?? template.name;
      const title = config.title ?? `专属好礼：${productName || '新人福利'}`;

      // 先构建卡片素材（封面下载/校验/上传）再建券：素材失败时不建券、不写 ISSUED，
      // 避免白占 totalCount 额度并触发终身幂等闸门（下次重试仍可完整走一遍）。
      const media = await this.buildCardMedia(corpId, {
        title,
        coverImage: template.product?.coverImage,
        deadlineAt,
      });
      if (!media) {
        this.logger.warn(
          `欢迎券卡片素材构建失败，未发券（下次重试可重新发放）: contact=${contactId} template=${template.id}`,
        );
        await this.patchSkip(contactId, meta, '福利卡片素材构建失败（未发券，可重试）');
        return { kind: 'COUPON', productName, card: null };
      }
      if (deadlineAt && Date.now() >= deadlineAt) {
        await this.patchSkip(contactId, meta, '欢迎福利跳过：耗时预算不足（优先发送文字欢迎语）');
        return null;
      }

      const coupon = await this.createWithRetry({
        templateId: template.id,
        contactId,
        expireAt: new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000),
        // 渠道自动发放无「发卡销售」：标记来源（livecode:{state} / welcome_default:{企微userid}；仅审计无查询消费点）
        issuedByMemberUserid: source,
      });

      const cardAt = new Date().toISOString();
      const sceneCoupons = isPlainRecord(meta.welcomeSceneCoupons)
        ? { ...meta.welcomeSceneCoupons }
        : {};
      sceneCoupons[scene] = {
        couponId: coupon.id,
        token: coupon.token,
        templateId: template.id,
        cardAt,
      };
      Object.assign(meta, {
        welcomeSceneCoupons: sceneCoupons,
        welcomeBenefitStatus: 'ISSUED',
        welcomeCouponId: coupon.id,
        welcomeCouponToken: coupon.token,
        welcomeCouponTemplateId: template.id,
        // 已成功出卡标记：后续重加/重试直接命中幂等闸门跳过，不再尝试重新出卡
        welcomeBenefitCardAt: cardAt,
      });
      await this.prisma.contact
        .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
        .catch((err: Error) =>
          this.logger.warn(`福利状态回写失败 contact=${contactId}: ${err.message}`),
        );
      this.logger.log(
        `欢迎福利发放: 来源=${source} template=${template.name} contact=${contactId} token=${coupon.token.slice(0, 8)}...`,
      );

      return {
        kind: 'COUPON',
        productName,
        card: { ...media, page: `pages/coupon/redeem.html?token=${coupon.token}` },
      };
    } finally {
      this.couponInFlight.delete(inFlightKey);
    }
  }

  /**
   * 已发券但从未成功出过卡（旧版本先建券后建卡失败 / 素材不可用）的记录：复用原券 token 重新出卡。
   * 不新建 Coupon（保留终身一张语义），成功后写 welcomeBenefitCardAt 标记，后续重加不再出卡；
   * 失败则不写标记，下次重试仍可再试。
   */
  private async rebuildCardForIssuedCoupon(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    config: WelcomeCardConfig;
    deadlineAt?: number;
    scene: WelcomeScene;
    token: string;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, config, deadlineAt, scene, token } = params;
    const coupon = await this.prisma.coupon.findUnique({
      where: { token },
      select: { id: true, token: true, templateId: true, status: true, expireAt: true },
    });
    if (
      !coupon ||
      coupon.status !== 'ISSUED' ||
      new Date(coupon.expireAt).getTime() <= Date.now()
    ) {
      this.logger.log(
        `欢迎券已发但不可复用出卡（不存在/已使用/过期）: contact=${contactId} token=${token.slice(0, 8)}...`,
      );
      return null;
    }
    const template = await this.prisma.couponTemplate.findUnique({
      where: { id: coupon.templateId },
      include: { product: { select: { name: true, coverImage: true, status: true } } },
    });
    if (!template || template.status !== 'ACTIVE' || template.deletedAt) {
      this.logger.warn(
        `欢迎券复用出卡跳过：模板不存在或未启用 template=${coupon.templateId} contact=${contactId}`,
      );
      return null;
    }
    const productName = template.product?.name ?? template.name;
    const card = await this.buildCard(corpId, {
      title: config.title ?? `专属好礼：${productName || '新人福利'}`,
      coverImage: template.product?.coverImage,
      page: `pages/coupon/redeem.html?token=${coupon.token}`,
      deadlineAt,
    });
    if (!card) {
      this.logger.warn(
        `欢迎券复用已发券重新出卡失败（保留券不重复发，下次重试可再出卡）: contact=${contactId} coupon=${coupon.id}`,
      );
      return null;
    }
    const cardAt = new Date().toISOString();
    const sceneCoupons = isPlainRecord(meta.welcomeSceneCoupons)
      ? { ...meta.welcomeSceneCoupons }
      : {};
    sceneCoupons[scene] = {
      couponId: coupon.id,
      token: coupon.token,
      templateId: coupon.templateId,
      ...(isPlainRecord(sceneCoupons[scene]) ? sceneCoupons[scene] : {}),
      cardAt,
    };
    meta.welcomeSceneCoupons = sceneCoupons;
    if (!meta.welcomeCouponToken || meta.welcomeCouponToken === coupon.token) {
      meta.welcomeBenefitCardAt = cardAt;
    }
    await this.prisma.contact
      .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
      .catch((err: Error) =>
        this.logger.warn(`福利出卡标记回写失败 contact=${contactId}: ${err.message}`),
      );
    this.logger.log(
      `欢迎券复用已发券重新出卡: contact=${contactId} coupon=${coupon.id} token=${coupon.token.slice(0, 8)}...`,
    );
    return { kind: 'COUPON', productName, card };
  }

  /** metadata 已出现欢迎券发放痕迹（token/id/ISSUED 任一）即视为已发过（旧顶层键，兼容历史记录） */
  private hasIssuedWelcomeInMeta(meta: Record<string, any>): boolean {
    return Boolean(
      meta.welcomeCouponToken || meta.welcomeCouponId || meta.welcomeBenefitStatus === 'ISSUED',
    );
  }

  /**
   * 场景券已发记录：
   * - 有新格式 welcomeSceneCoupons → 仅按 scene 命中（不同场景互不阻断）；
   * - 无新格式（历史存量记录，旧顶层键不含 scene）→ 视为已发，老客任何场景均不重发。
   */
  private getSceneCouponRecord(
    meta: Record<string, any>,
    scene: WelcomeScene,
  ): { token?: string; cardAt?: string } | null {
    if (isPlainRecord(meta.welcomeSceneCoupons)) {
      const rec = (meta.welcomeSceneCoupons as Record<string, any>)[scene];
      if (!isPlainRecord(rec)) return null;
      return {
        token: typeof rec.token === 'string' ? rec.token : undefined,
        cardAt: typeof rec.cardAt === 'string' ? rec.cardAt : undefined,
      };
    }
    if (this.hasIssuedWelcomeInMeta(meta)) {
      return {
        token: typeof meta.welcomeCouponToken === 'string' ? meta.welcomeCouponToken : undefined,
        cardAt:
          typeof meta.welcomeBenefitCardAt === 'string' ? meta.welcomeBenefitCardAt : undefined,
      };
    }
    return null;
  }

  /** 券来源审计标记：DEFAULT 沿用旧格式；新场景加 welcome_scene:{scene}: 前缀便于按场景隔离 */
  private buildCouponSource(
    scene: WelcomeScene,
    liveCodeState: string | undefined,
    ownerWecomUserid: string | undefined,
  ): string {
    const base = liveCodeState
      ? `livecode:${liveCodeState}`
      : `welcome_default:${ownerWecomUserid ?? 'direct'}`;
    return scene === 'DEFAULT' ? base : `welcome_scene:${scene}:${base}`;
  }

  /** DB 兜底按场景匹配欢迎来源券：本场景标记 + 无场景前缀的历史券（老客不重发） */
  private buildDbIssuedOr(scene: WelcomeScene): Prisma.CouponWhereInput[] {
    const legacyOr: Prisma.CouponWhereInput[] = [
      { issuedByMemberUserid: { startsWith: 'welcome_default:' } },
      { issuedByMemberUserid: { startsWith: 'livecode:' } },
    ];
    if (scene === 'DEFAULT') return legacyOr;
    return [
      { issuedByMemberUserid: { startsWith: `welcome_scene:${scene}:` } },
      {
        AND: [
          { OR: legacyOr },
          { NOT: { issuedByMemberUserid: { startsWith: 'welcome_scene:' } } },
        ],
      },
    ];
  }

  /**
   * 新人礼卡片（WELCOME_GIFT）：
   * - 不在加好友回调现场建券，不消耗 20s 窗口内 DB 事务与 Contact 幂等锁；
   * - 优先取 config.welcomeGiftPackId 指定礼包，缺省取当前生效中的最新 ACTIVE 礼包；
   * - 封面图经 Redis 缓存企微 media_id（2.5 天 TTL），点击直达 pages/welcome-gift/index.html。
   */
  private async issueWelcomeGiftCard(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    config: WelcomeCardConfig;
    deadlineAt?: number;
  }): Promise<WelcomeBenefit> {
    const { corpId, contactId, meta, config, deadlineAt } = params;
    try {
      const now = new Date();
      const pack = config.welcomeGiftPackId
        ? await this.prisma.welcomeGiftPack.findFirst({
            where: {
              id: config.welcomeGiftPackId,
              status: 'ACTIVE',
              AND: [
                { OR: [{ startAt: null }, { startAt: { lte: now } }] },
                { OR: [{ endAt: null }, { endAt: { gt: now } }] },
              ],
            },
            select: { id: true, title: true, coverImage: true },
          })
        : await this.prisma.welcomeGiftPack.findFirst({
            where: {
              status: 'ACTIVE',
              AND: [
                { OR: [{ startAt: null }, { startAt: { lte: now } }] },
                { OR: [{ endAt: null }, { endAt: { gt: now } }] },
              ],
            },
            orderBy: { updatedAt: 'desc' },
            select: { id: true, title: true, coverImage: true },
          });

      if (!pack) {
        this.logger.warn(
          `欢迎语新人礼卡片跳过：无启用中的新人礼活动 contact=${contactId} packId=${config.welcomeGiftPackId ?? 'default'}`,
        );
        return { kind: 'NONE', card: null };
      }

      const title = config.title || pack.title || '专属新人礼，一键领取';
      const page = config.welcomeGiftPackId
        ? `pages/welcome-gift/index.html?source=welcome&packId=${pack.id}`
        : 'pages/welcome-gift/index.html?source=welcome';

      const media = await this.buildCachedCardMedia(corpId, {
        title,
        coverImage: pack.coverImage,
        deadlineAt,
      });
      if (!media) return { kind: 'NONE', card: null };
      return { kind: 'WELCOME_GIFT', card: { ...media, page } };
    } catch (err: any) {
      this.logger.warn(`新人礼卡片组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /** 带 Redis 2.5 天缓存的卡片素材构建（供新人礼卡片复用，避免每次加好友重复上传临时素材） */
  private async buildCachedCardMedia(
    corpId: string,
    params: { title: string; coverImage?: string | null; deadlineAt?: number },
  ): Promise<{ appid: string; title: string; picMediaId: string } | null> {
    const appid = this.settings.get('MINIAPP_APPID') ?? '';
    if (!appid) {
      this.logger.warn('未配置 MINIAPP_APPID，欢迎卡降级纯文本');
      return null;
    }
    const serverUrl = resolveServerUrl(this.settings);
    const coverUrl = resolveCardCoverUrl(params.coverImage ?? null, serverUrl);
    const hash = createHash('sha1').update(`${corpId}:${coverUrl}`).digest('hex');
    const cacheKey = `welcome:gift:card:media_id:${hash}`;

    try {
      const cached = await this.redis?.get<string>(cacheKey);
      if (cached) {
        return { appid, title: truncateUtf8Bytes(params.title, 64), picMediaId: cached };
      }
    } catch {
      // Redis 不可用时降级直传
    }

    const media = await this.buildCardMedia(corpId, params);
    if (media) {
      try {
        await this.redis?.set(cacheKey, media.picMediaId, WELCOME_GIFT_MEDIA_CACHE_TTL_MS);
      } catch {
        // 忽略缓存写失败
      }
    }
    return media;
  }

  /** 商品卡：发放时校验商品存在且 ACTIVE（缺失/下架降级纯文本，patchSkip 记因） */
  private async issueProductCard(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    config: WelcomeCardConfig;
    deadlineAt?: number;
  }): Promise<WelcomeBenefit> {
    const { corpId, contactId, meta, config, deadlineAt } = params;
    try {
      const product = await this.prisma.product.findUnique({
        where: { id: config.productId! },
        // slug 是小程序商品详情页 onLoad 读取的路径参数（pages/product/detail?slug=...），
        // 不能传 productId（详情页只认 slug，缺参会提示「参数缺失」）；口径同侧边栏/客服商品卡
        select: { name: true, slug: true, coverImage: true, status: true },
      });
      if (!product || product.status !== 'ACTIVE') {
        await this.patchSkip(contactId, meta, '欢迎商品不存在或已下架');
        return { kind: 'NONE', card: null };
      }
      const card = await this.buildCard(corpId, {
        title: config.title || product.name,
        coverImage: product.coverImage,
        page: `pages/product/detail.html?slug=${product.slug}`,
        deadlineAt,
      });
      if (!card) return { kind: 'NONE', card: null };
      return { kind: 'PRODUCT', card, productName: product.name };
    } catch (err: any) {
      this.logger.warn(`商品卡组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /** 测肤卡：封面走 WELCOME_SKIN_CARD_COVER_URL（缺省内置默认封面），页面直指测肤 tab */
  private async issueSkinCard(
    corpId: string,
    config: WelcomeCardConfig,
    deadlineAt?: number,
  ): Promise<WelcomeBenefit> {
    try {
      const card = await this.buildCard(corpId, {
        title: config.title || SKIN_CARD_DEFAULT_TITLE,
        coverImage: this.settings.get(WELCOME_SKIN_COVER_URL_KEY) ?? null,
        page: SKIN_CARD_PAGE,
        deadlineAt,
      });
      if (!card) return { kind: 'NONE', card: null };
      return { kind: 'SKIN', card };
    } catch (err: any) {
      this.logger.warn(`测肤卡组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /** 欢迎语小程序卡片：上传封面临时素材（失败降级 null → 纯文本欢迎语）；title 按企微 ≤64 字节截断 */
  private async buildCard(
    corpId: string,
    params: { title: string; coverImage?: string | null; page: string; deadlineAt?: number },
  ): Promise<WelcomeBenefit['card']> {
    const media = await this.buildCardMedia(corpId, params);
    return media ? { ...media, page: params.page } : null;
  }

  /**
   * 卡片素材构建（与 page 解耦）：下载/校验封面 → 换取 access_token → 上传临时素材。
   * 券卡需先拿到 coupon.token 才能拼 page，故拆出本方法让券卡「先备素材、后建券」。
   * 失败返回 null 并已在日志给出阶段与原因（封面/Token/上传）。
   */
  private async buildCardMedia(
    corpId: string,
    params: { title: string; coverImage?: string | null; deadlineAt?: number },
  ): Promise<{ appid: string; title: string; picMediaId: string } | null> {
    try {
      if (params.deadlineAt && Date.now() >= params.deadlineAt) {
        this.logger.warn('欢迎卡片跳过：耗时预算不足，降级纯文本');
        return null;
      }
      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，欢迎卡降级纯文本');
        return null;
      }
      const serverUrl = resolveServerUrl(this.settings);
      const defaultCoverUrl = getDefaultCardCoverUrl(serverUrl);
      let coverUrl = resolveCardCoverUrl(params.coverImage ?? null, serverUrl);
      const coverTimeoutMs = params.deadlineAt
        ? Math.max(500, Math.min(CARD_FETCH_TIMEOUT_MS, params.deadlineAt - Date.now()))
        : CARD_FETCH_TIMEOUT_MS;
      let fetched = await this.fetchCardCover(coverUrl, coverTimeoutMs);
      // 源图非 PNG/JPEG（webp/gif/HTML 兜底页等）或拉取失败 → 回落默认封面再试一次；
      // 本来就用的默认封面则不再重复兜底（避免对同一 URL 拉两次）。
      if (!fetched.ok && coverUrl !== defaultCoverUrl) {
        this.logger.warn(
          `欢迎卡片封面不可用，回落默认封面: coverUrl=${coverUrl} status=${fetched.status ?? 'N/A'} ` +
            `content-type=${fetched.contentType ?? 'N/A'} bytes=${fetched.bytes ?? 0} reason=${fetched.reason}`,
        );
        if (params.deadlineAt && Date.now() >= params.deadlineAt) {
          this.logger.warn('欢迎卡片跳过：封面回落时超出耗时预算，降级纯文本');
          return null;
        }
        const fallbackTimeoutMs = params.deadlineAt
          ? Math.max(500, Math.min(CARD_FETCH_TIMEOUT_MS, params.deadlineAt - Date.now()))
          : CARD_FETCH_TIMEOUT_MS;
        coverUrl = defaultCoverUrl;
        fetched = await this.fetchCardCover(defaultCoverUrl, fallbackTimeoutMs);
      }
      if (!fetched.ok || !fetched.buffer) {
        this.logger.warn(
          `欢迎卡片封面拉取失败（降级纯文本）: coverUrl=${coverUrl} status=${fetched.status ?? 'N/A'} ` +
            `content-type=${fetched.contentType ?? 'N/A'} bytes=${fetched.bytes ?? 0} reason=${fetched.reason}`,
        );
        return null;
      }
      const buffer = fetched.buffer;
      if (params.deadlineAt && Date.now() >= params.deadlineAt) {
        this.logger.warn('欢迎卡片跳过：封面下载后超出耗时预算，降级纯文本');
        return null;
      }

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
      };
    } catch (err: any) {
      this.logger.warn(`欢迎卡片素材构建失败（降级纯文本）: ${err.message}`);
      return null;
    }
  }

  /**
   * 下载封面并按魔数校验是否为合法 PNG/JPEG。
   * 返回结构化结果（含 url/status/content-type/字节数/失败原因）供上层写可定位日志与判断回落。
   */
  private async fetchCardCover(url: string, timeoutMs: number): Promise<CoverFetchResult> {
    let status: number | undefined;
    let contentType: string | undefined;
    let bytes: number | undefined;
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      status = resp.status;
      contentType = resp.headers?.get?.('content-type') ?? undefined;
      if (!resp.ok) {
        return { ok: false, url, status, contentType, bytes, reason: `HTTP ${resp.status}` };
      }
      const buffer = Buffer.from(await resp.arrayBuffer());
      bytes = buffer.length;
      const format = detectImageFormat(buffer);
      if (format === 'unknown') {
        return {
          ok: false,
          url,
          status,
          contentType,
          bytes,
          reason: '非 PNG/JPEG 图片（魔数不匹配）',
        };
      }
      return { ok: true, url, status, contentType, bytes, buffer };
    } catch (err: any) {
      return { ok: false, url, status, contentType, bytes, reason: err?.message ?? String(err) };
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

function isPlainRecord(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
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
