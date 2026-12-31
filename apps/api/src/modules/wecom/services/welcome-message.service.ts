import { Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_WELCOME_TEXT,
  WELCOME_MESSAGE_TEXT_KEY,
  WELCOME_SCENE_TEMPLATES_KEY,
  parseWelcomeCardConfig,
  parseWelcomeScene,
  parseWelcomeSceneTemplates,
  renderWelcomeTemplate,
  resolveWelcomeTemplate,
  type WelcomeCardConfig,
  type WelcomeCardKind,
  type WelcomeScene,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';
import {
  WELCOME_DEFAULT_CARD_KEY,
  WelcomeBenefitService,
  type WelcomeBenefit,
} from './welcome-benefit.service';

/** 欢迎语上下文变量（固定文案模板占位符） */
interface WelcomeVars {
  nickname: string;
  skuNames: string;
  channel: string;
  /** OneID 已归并小程序 User → 老客户 */
  isKnown: boolean;
  /** 新客欢迎福利商品名（活码绑券且已发放时存在，文案可自然提及） */
  benefitProduct?: string;
}

/**
 * 时间窗口预算（企微 send_welcome_msg 事件后 20 秒内、每个 WelcomeCode 仅一次）：
 * - oneidMergeWaitMs：无昵称时等待 OneID 归并回填昵称的窗口（已有昵称不再白等）
 * - totalBudgetMs：从 sendWelcome 入口起算的总预算（20s 窗口留 5s 余量）
 * - sendReserveMs：预留给 getAccessToken + send_welcome_msg 的时间，福利构建必须在此之前完成
 */
export const WELCOME_TIMING = {
  oneidMergeWaitMs: 800,
  totalBudgetMs: 15_000,
  sendReserveMs: 3_000,
};

/**
 * 加好友欢迎语：固定文案模板渲染（不调用 LLM）→ 企微 send_welcome_msg 发送。
 * - 文案来源：SystemSetting WELCOME_MESSAGE_TEXT（留空用 DEFAULT_WELCOME_TEXT），支持 {{var}} 变量
 * - 时间窗口：总预算看门狗（totalBudgetMs），福利卡构建慢/失败降级纯文字；预算耗尽记 SKIPPED 不发
 * - 幂等：仅 welcomeStatus=SENT 视为已发（失败允许企微重试回调重发）；同进程内并发用 in-flight 去重
 */
@Injectable()
export class WelcomeMessageService {
  private readonly logger = new Logger(WelcomeMessageService.name);
  /** 同进程内并发去重：防止同一 Contact 的重试回调与首轮并发重复发送 */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly benefitService: WelcomeBenefitService,
  ) {}

  /** fire-and-forget 调用，内部吞掉一切异常（不阻断归因回调） */
  async sendWelcome(params: {
    corpId: string;
    externalUserId: string;
    welcomeCode: string;
    /** 回调 UserID（添加方成员），透传给福利发放做来源审计 */
    ownerWecomUserid?: string;
    /** 回调 State 识别的欢迎语场景（缺省读 Contact.metadata.welcomeScene，再兜底 DEFAULT） */
    welcomeScene?: WelcomeScene;
  }): Promise<void> {
    try {
      await this.doSend(params);
    } catch (err: any) {
      this.logger.warn(`欢迎语发送失败（降级，不影响归因）: ${err.message}`);
    }
  }

  private async doSend({
    corpId,
    externalUserId,
    welcomeCode,
    ownerWecomUserid,
    welcomeScene,
  }: {
    corpId: string;
    externalUserId: string;
    welcomeCode: string;
    ownerWecomUserid?: string;
    welcomeScene?: WelcomeScene;
  }): Promise<void> {
    const startedAt = Date.now();
    const deadlineAt = startedAt + WELCOME_TIMING.totalBudgetMs;

    const findContact = () =>
      this.prisma.contact.findUnique({
        where: { openId: externalUserId },
        include: { user: { select: { nickname: true } } },
      });
    let contact = await findContact();
    if (!contact) return;

    // 幂等闸门：仅 SENT 视为已发；失败/跳过/中断允许企微重试回调重新进入
    const meta = { ...((contact.metadata as Record<string, any>) ?? {}) };
    if (this.isAlreadySent(meta)) return;
    if (this.inFlight.has(contact.id)) {
      this.logger.warn(`欢迎语发送中，跳过并发重复回调: ${externalUserId}`);
      return;
    }
    const contactId = contact.id;
    const scene = parseWelcomeScene(welcomeScene ?? meta.welcomeScene);
    this.inFlight.add(contactId);
    try {
      // attempt 占位：覆盖上一次失败的 welcomeAttemptAt/状态，清掉旧错误与历史遗留的 welcomeSentAt
      delete meta.welcomeSentAt;
      delete meta.welcomeError;
      Object.assign(meta, {
        welcomeAttemptAt: new Date(startedAt).toISOString(),
        welcomeStatus: 'PENDING',
        welcomeScene: scene,
      });
      await this.prisma.contact.update({
        where: { id: contact.id },
        data: { metadata: { ...meta } },
      });

      // OneID 归并竞态：仅当昵称尚缺失时等一个窗口重查（固定文案无需为等 userId 白耗窗口）
      const hasNickname = hasUsableNickname(contact);
      if (
        !contact.userId &&
        !hasNickname &&
        WELCOME_TIMING.oneidMergeWaitMs > 0 &&
        this.remainingBudgetMs(deadlineAt) > WELCOME_TIMING.sendReserveMs
      ) {
        const waitMs = Math.min(
          WELCOME_TIMING.oneidMergeWaitMs,
          this.remainingBudgetMs(deadlineAt) - WELCOME_TIMING.sendReserveMs,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        contact = await findContact();
        if (!contact) return;
      }

      const nickname = contact.user?.nickname?.trim() || contact.nickname?.trim() || '';
      const isKnown = Boolean(contact.userId);

      // 加好友欢迎福利（活码绑定优先，直加走全局默认）：看门狗限时，慢/失败降级纯文字，不拖死欢迎语
      const benefit = await this.issueBenefitWithWatchdog(
        {
          corpId,
          contactId: contact.id,
          meta,
          ownerWecomUserid,
          scene,
        },
        deadlineAt,
      );

      const vars = await this.collectVars(
        contact.id,
        meta,
        contact.utmSource,
        nickname,
        isKnown,
        benefit,
      );
      const content = this.buildContent(
        vars,
        benefit?.kind ?? 'NONE',
        Boolean(benefit?.card),
        scene,
      );

      const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
      if (!secret) {
        await this.patchStatus(contact.id, meta, 'SKIPPED', 'WX_WORK_SIDEBAR_SECRET 未配置');
        return;
      }
      if (this.remainingBudgetMs(deadlineAt) <= 0) {
        await this.patchStatus(
          contact.id,
          meta,
          'SKIPPED',
          `超过欢迎语窗口预算（>${WELCOME_TIMING.totalBudgetMs}ms），放弃发送`,
        );
        return;
      }

      try {
        const token = await this.wecomApi.getAccessToken(corpId, secret);
        if (this.remainingBudgetMs(deadlineAt) <= 0) {
          await this.patchStatus(
            contact.id,
            meta,
            'SKIPPED',
            `获取 access_token 后超出欢迎语窗口预算（>${WELCOME_TIMING.totalBudgetMs}ms），放弃发送`,
          );
          return;
        }
        await this.wecomApi.sendWelcomeMsg(token, {
          code: welcomeCode,
          content,
          miniprogram: benefit?.card ?? undefined,
        });
        await this.patchStatus(contact.id, meta, 'SENT');
        this.logger.log(
          `欢迎语已发送: ${externalUserId} (${vars.channel})${benefit?.card ? ' + 福利卡片' : ''}`,
        );
      } catch (err: any) {
        await this.patchStatus(contact.id, meta, 'FAILED', err.message);
        throw err; // 交由 sendWelcome 统一 log.warn
      }
    } finally {
      this.inFlight.delete(contactId);
    }
  }

  /** 幂等判定：SENT 才视为已发；兼容历史只有 welcomeSentAt、无 welcomeStatus 的记录 */
  private isAlreadySent(meta: Record<string, any>): boolean {
    return meta.welcomeStatus === 'SENT' || (!meta.welcomeStatus && Boolean(meta.welcomeSentAt));
  }

  private remainingBudgetMs(deadlineAt: number): number {
    return deadlineAt - Date.now();
  }

  /**
   * 福利发放看门狗：超出预留发送时间仍未完成则放弃等待，降级纯文字并记录原因。
   * deadlineAt 同步透传给福利服务，使其在内部 await 边界自行收敛，避免超时后继续写 metadata。
   */
  private async issueBenefitWithWatchdog(
    params: {
      corpId: string;
      contactId: string;
      meta: Record<string, any>;
      ownerWecomUserid?: string;
      scene: WelcomeScene;
    },
    deadlineAt: number,
  ): Promise<WelcomeBenefit | null> {
    const budgetMs = this.remainingBudgetMs(deadlineAt) - WELCOME_TIMING.sendReserveMs;
    if (budgetMs <= 0) {
      Object.assign(params.meta, {
        welcomeBenefitStatus: 'SKIPPED',
        welcomeBenefitSkipReason: '欢迎福利跳过：耗时预算不足（优先发送文字欢迎语）',
      });
      return null;
    }
    const TIMEOUT = Symbol('benefit-timeout');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.benefitService.issueForContact({
          ...params,
          deadlineAt: Date.now() + budgetMs,
        }),
        new Promise<typeof TIMEOUT>((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT), budgetMs);
        }),
      ]);
      if (result === TIMEOUT) {
        this.logger.warn(
          `欢迎福利构建超时（>${budgetMs}ms），降级纯文字欢迎语: contact=${params.contactId}`,
        );
        Object.assign(params.meta, {
          welcomeBenefitStatus: 'SKIPPED',
          welcomeBenefitSkipReason: '福利构建超时（优先发送文字欢迎语）',
        });
        return null;
      }
      return result;
    } catch (err: any) {
      this.logger.warn(`欢迎福利发放异常（降级纯文字欢迎语）: ${err.message}`);
      Object.assign(params.meta, {
        welcomeBenefitStatus: 'SKIPPED',
        welcomeBenefitSkipReason: '福利发放异常（优先发送文字欢迎语）',
      });
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 上下文收集：已购 SKU（PAID/SHIPPED/COMPLETED）+ 渠道名 + 称呼 + 老客标记 + 新客福利 */
  private async collectVars(
    contactId: string,
    meta: Record<string, any>,
    utmSource: string | null | undefined,
    nickname: string,
    isKnown: boolean,
    benefit: WelcomeBenefit | null,
  ): Promise<WelcomeVars> {
    const orders = await this.prisma.order.findMany({
      where: { contactId, status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] } },
      include: { product: { select: { name: true } } },
      orderBy: { paidAt: 'desc' },
      take: 5,
    });
    const skuNames = orders
      .map((o) => o.product?.name)
      .filter((n): n is string => Boolean(n))
      .join('、');

    let channel = utmSource ?? '';
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { name: true },
      });
      if (liveCode) channel = liveCode.name;
    }

    return {
      nickname: nickname || '朋友',
      skuNames,
      channel: channel || '直接添加',
      isKnown,
      ...(benefit?.productName ? { benefitProduct: benefit.productName } : {}),
    };
  }

  /** 固定文案渲染（场景模板 → 全局模板 → 默认模板）+ 按卡型追加引导句 */
  private buildContent(
    vars: WelcomeVars,
    cardKind: WelcomeCardKind,
    hasCard: boolean,
    scene: WelcomeScene,
  ): string {
    const template = this.resolveSceneTemplate(scene).text || DEFAULT_WELCOME_TEXT;
    const base = renderWelcomeTemplate(template, vars);
    const appendix = this.cardAppendix(cardKind, vars.benefitProduct, hasCard);
    return appendix ? `${base} ${appendix}` : base;
  }

  /** 场景模板逐字段回落全局默认（文案；卡由 welcome-benefit 独立解析） */
  private resolveSceneTemplate(scene: WelcomeScene): {
    text: string | null;
    card: WelcomeCardConfig | null;
  } {
    const templates = parseWelcomeSceneTemplates(this.settings.get(WELCOME_SCENE_TEMPLATES_KEY));
    const globalCard = parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY));
    return resolveWelcomeTemplate(scene, templates, {
      text: this.settings.get(WELCOME_MESSAGE_TEXT_KEY) ?? null,
      card: globalCard,
    });
  }

  /** 固定模板的卡型追加句（NONE 不追加；无卡降级不得出现「点击下方卡片」） */
  private cardAppendix(
    kind: WelcomeCardKind,
    productName: string | undefined,
    hasCard: boolean,
  ): string {
    if (!hasCard) {
      // 券卡素材临时失败时券尚未发出/卡片缺失：给无卡安慰话术，不引导点击不存在的卡片
      return kind === 'COUPON' ? '专属好礼正在为您准备中，稍后由专属顾问发给您～' : '';
    }
    switch (kind) {
      case 'WELCOME_GIFT':
        return '点击下方卡片一键领取您的专属新人礼～';
      case 'COUPON':
        return productName ? '点击下方卡片即可领取您的专属好礼～' : '';
      case 'PRODUCT':
        return `点击下方卡片看看这件${productName ?? '好物'}～`;
      case 'SKIN':
        return '点击下方卡片免费测测你的肤质～';
      default:
        return '';
    }
  }

  /** metadata 状态回写；sendWelcomeMsg 已失败时容错（不再抛）。SENT 写 welcomeSentAt，失败/跳过清掉 */
  private async patchStatus(
    contactId: string,
    meta: Record<string, any>,
    status: 'SENT' | 'FAILED' | 'SKIPPED',
    error?: string,
  ): Promise<void> {
    const next: Record<string, any> = { ...meta, welcomeStatus: status };
    if (status === 'SENT') {
      next.welcomeSentAt = new Date().toISOString();
      delete next.welcomeError;
    } else {
      delete next.welcomeSentAt;
      if (error) next.welcomeError = error.slice(0, 200);
    }
    Object.assign(meta, next);
    try {
      await this.prisma.contact.update({
        where: { id: contactId },
        data: { metadata: { ...next } },
      });
    } catch (err: any) {
      this.logger.warn(`欢迎语状态回写失败: ${err.message}`);
    }
  }
}

function hasUsableNickname(contact: {
  nickname?: string | null;
  user?: { nickname?: string | null } | null;
}): boolean {
  return Boolean(contact.user?.nickname?.trim() || contact.nickname?.trim());
}
