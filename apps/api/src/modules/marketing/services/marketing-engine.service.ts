import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { randomBytes } from 'crypto';
import { Prisma } from '@meiliclub/database';
import type { Event, MarketingStrategy } from '@meiliclub/database';
import {
  MarketingFrequencyCapSchema,
  WELCOME_SCENE_TEMPLATES_KEY,
  parseWelcomeCardConfig,
  parseWelcomeSceneTemplates,
} from '@meiliclub/shared';
import { EVENT_RECEIVED } from '../../event/services/event.service';
import { PointsService } from '../../points/services/points.service';
import { SettingsService } from '../../settings/settings.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { MarketingStrategyService } from './marketing-strategy.service';
import { WELCOME_DEFAULT_CARD_KEY } from '../../wecom/services/welcome-benefit.service';
import { MarketingDecisionService, type DecisionOutcome } from './marketing-decision.service';
import { MarketingGrantNotifyService } from './marketing-grant-notify.service';

const COUPON_TOKEN_RETRY_LIMIT = 3;

/**
 * 营销引擎（F13）：统一事件流监听 → 策略匹配 → 频控 → 决策 → 分级执行。
 *
 * 分级自动化（2026-12-10 item 35 修订，item 43 二期扩展）：
 * GRANT_POINTS 全自动静默入账（积分入流水）+ 同事务建到账通知单（PointsNotice，
 * 用户端弹窗承接）；GRANT_COUPON「不领不入账」（券 userId=null + 发放单归属意图），
 * 发放后 best-effort 站外通知——KF 48h 窗口内发小程序卡片（owner 拍板，MarketingGrantNotifyService 局部
 * 声明消息能力），不在窗口/订阅模板未配置则静默留 PENDING 待进站弹窗承接；
 * SUGGEST_COUPON 只落 SUGGESTED 建议行，实际发券永远在 sidebar REST（销售确认，
 * 触达红线保留于该动作）。
 *
 * 可靠性：EventEmitter2 是进程内通知，重启窗口丢事件由补扫（event-replay）兜底；
 * 实时广播与补扫双投递靠 MarketingRun @@unique([strategyId, eventId]) 幂等（P2002 静默），
 * run.id 是后续入账幂等键的锚点（MARKETING_GRANT:${runId}）。
 * 监听器整体吞异常：绝不炸回 emit 调用方（注册/登录主链路）。
 */
@Injectable()
export class MarketingEngineService {
  private readonly logger = new Logger(MarketingEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly pointsService: PointsService,
    private readonly strategyService: MarketingStrategyService,
    private readonly decisionService: MarketingDecisionService,
    private readonly grantNotify: MarketingGrantNotifyService,
  ) {}

  @OnEvent(EVENT_RECEIVED, { async: true })
  async onEventReceived(event: Event): Promise<void> {
    try {
      // 门控（灰度，对齐 AGENT_TRIGGER_ENABLED）：缺省非 true 零行为
      if (this.settings.get('MARKETING_ENGINE_ENABLED') !== 'true') return;
      const strategies = await this.strategyService.listEnabledByEventType(event.type);
      for (const strategy of strategies) {
        // 策略间隔离：单策略失败不影响其余策略与其他事件消费
        await this.processStrategy(strategy, event).catch((err: Error) =>
          this.logger.warn(
            `营销策略处理失败 strategy=${strategy.id} event=${event.id}: ${err.message}`,
          ),
        );
      }
    } catch (err) {
      this.logger.warn(`MarketingEngine onEventReceived failed: ${(err as Error).message}`);
    }
  }

  private async processStrategy(strategy: MarketingStrategy, event: Event): Promise<void> {
    // 1. 主体解析（Event 身份列现成；USER 靠 userId / CONTACT 靠 contactId，不可交叉）
    //    CONTACT 兜底桥（item 34 测肤送券）：小程序侧事件（如 behavior.skin_test_completed）
    //    只带 userId，按 OneID 归并反查 Contact 补解析——仅空写不覆盖既有 contactId（OneID 1:1）
    let subjectId = strategy.subjectType === 'USER' ? event.userId : event.contactId;
    if (!subjectId && strategy.subjectType === 'CONTACT') {
      subjectId = await this.resolveContactByUserId(event.userId);
    }
    if (!subjectId) {
      this.logger.debug(
        `策略 ${strategy.id}(${strategy.name}) 事件 ${event.type} 缺${strategy.subjectType === 'USER' ? 'userId' : 'contactId'}，跳过`,
      );
      return;
    }

    // 2. 频控（窗口内非 SKIPPED/FAILED 的 run 计数；拦截只记日志不建行，防高频事件刷审计表）
    if (await this.isFrequencyCapped(strategy, subjectId)) return;

    // 2.5 竞合防线：欢迎语存在券卡路径（全局默认或任一启用活码 cover COUPON 且配了模板）时，
    // 加好友时机的券触达已由欢迎流程自动承担（含直加兜底），引擎再产建议会让销售确认后双份发券——
    // 建 SKIPPED run 落审计（策略不动，欢迎券路径撤掉即恢复建议）
    if (
      strategy.action === 'SUGGEST_COUPON' &&
      event.type === 'lifecycle.friend_added' &&
      (await this.hasEnabledWelcomeDefault())
    ) {
      try {
        await this.prisma.marketingRun.create({
          data: {
            strategyId: strategy.id,
            eventId: event.id,
            eventType: event.type,
            subjectType: strategy.subjectType,
            subjectId,
            decisionMode: strategy.decisionMode,
            status: 'SKIPPED',
            decision: {
              shouldGrant: false,
              reason: '加好友发券已由欢迎福利自动执行',
              skipReason: '全局默认欢迎福利启用中，引擎建议停发防双份券',
            },
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          this.logger.debug(
            `竞合防线幂等跳过（同事件对同策略已落 SKIPPED 审计行）strategy=${strategy.id} event=${event.id}`,
          );
          return;
        }
        throw err;
      }
      return;
    }

    // 3. 建 run（幂等锚点；双投递/多实例竞态由唯一索引兜底）
    let runId: string;
    try {
      const run = await this.prisma.marketingRun.create({
        data: {
          strategyId: strategy.id,
          eventId: event.id,
          eventType: event.type,
          subjectType: strategy.subjectType,
          subjectId,
          decisionMode: strategy.decisionMode,
          status: 'PENDING',
        },
      });
      runId = run.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return; // 同事件对同策略已处理（实时广播 + 补扫双投递）
      }
      throw err;
    }

    // 4. 决策（RULE 直判 / AI fail-closed）
    let outcome: DecisionOutcome;
    try {
      outcome = await this.decisionService.decide(strategy, event, subjectId);
    } catch (err) {
      await this.markRunFailed(runId, (err as Error).message);
      return;
    }

    // 5. 分级执行
    if (!outcome.output.shouldGrant) {
      await this.prisma.marketingRun.update({
        where: { id: runId },
        data: { status: 'SKIPPED', decision: outcome.output },
      });
      return;
    }
    if (strategy.action === 'GRANT_POINTS') {
      await this.executeGrantPoints(strategy, runId, subjectId, outcome);
    } else if (strategy.action === 'GRANT_COUPON') {
      await this.executeGrantCoupon(strategy, runId, subjectId, outcome);
    } else {
      await this.executeSuggestCoupon(strategy, runId, subjectId, outcome);
    }
  }

  /**
   * CONTACT 主体兜底：payload 只带 userId 无 contactId 时按 Contact.userId 反查（item 34）。
   * 状态口径照 ContactStatus 现有用法（ARCHIVED 不参与，对齐 customer-profile/agent-trigger）；
   * 多行取 lastActiveAt 最新；查不到返回 null（调用方保持跳过不报错）。
   */
  private async resolveContactByUserId(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const contact = await this.prisma.contact.findFirst({
      where: { userId, status: { not: 'ARCHIVED' } },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true },
    });
    if (!contact) {
      this.logger.debug(`CONTACT 兜底反查未命中 userId=${userId}（无归并 Contact），跳过`);
    }
    return contact?.id ?? null;
  }

  /** GRANT_POINTS：事务内幂等入账（P2002 抛错由上层 catch 记日志，run 留 PENDING 不误标 EXECUTED）；
   *  earn 成功后同事务建积分到账通知单（PointsNotice，二期 item 43），用户端弹窗承接 */
  private async executeGrantPoints(
    strategy: MarketingStrategy,
    runId: string,
    subjectId: string,
    outcome: DecisionOutcome,
  ): Promise<void> {
    const ledger = await this.prisma.$transaction(async (tx) => {
      const ledger = await this.pointsService.earn(tx, {
        userId: subjectId,
        delta: strategy.grantPointsAmount ?? 0,
        reason: `营销策略：${strategy.name}`,
        reasonCode: 'MARKETING_GRANT',
        idempotencyKey: `MARKETING_GRANT:${runId}`,
        metadata: {
          strategyId: strategy.id,
          runId,
          eventType: strategy.triggerEventType,
        },
      });
      // 积分到账通知单（二期 item 43）：ledgerId unique 幂等——upsert 同 run 重放不重建、
      // 不覆盖已 DISPLAYED 回执；delta<=0 的误配置不入通知（避免「+0 分」弹窗）。
      // 扫码/核销等用户主动操作的入账不建单（PointsNotice 只由本钩子写入）。
      if (ledger.delta > 0) {
        await tx.pointsNotice.upsert({
          where: { ledgerId: ledger.id },
          create: { ledgerId: ledger.id, ownerUserId: subjectId },
          update: {},
        });
      }
      return ledger;
    });
    await this.prisma.marketingRun.update({
      where: { id: runId },
      data: { status: 'EXECUTED', grantRef: ledger.id, decision: outcome.output },
    });
    this.logger.log(
      `营销发放：策略「${strategy.name}」用户=${subjectId} +${strategy.grantPointsAmount} 分（run=${runId}）`,
    );
  }

  /**
   * GRANT_COUPON：「不领不入账」（item 35）——事务内两步，券实例不直归属（userId=null，
   * ISSUED 语义=已发放待领取），归属意图记在发放单 CouponGrant（ownerUserId=主体），
   * 用户领取（coupon-grants claim）时才绑 claimedUserId。
   * 发放后 best-effort 站外通知：KF 48h 窗口内发小程序卡片，否则留 PENDING 待弹窗承接。
   * fail-closed：模板不可用/上限不足 SKIPPED 不建券。
   */
  private async executeGrantCoupon(
    strategy: MarketingStrategy,
    runId: string,
    subjectId: string,
    outcome: DecisionOutcome,
  ): Promise<void> {
    const template = await this.prisma.couponTemplate.findFirst({
      where: { id: strategy.couponTemplateId ?? '', status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        name: true,
        validDays: true,
        totalCount: true,
        product: { select: { coverImage: true } },
      },
    });
    const skip = (reason: string) =>
      this.prisma.marketingRun.update({
        where: { id: runId },
        data: {
          status: 'SKIPPED',
          decision: { ...outcome.output, shouldGrant: false, skipReason: reason },
        },
      });
    if (!template) {
      await skip('兑换卡模板不存在、已下架或未启用');
      return;
    }
    if (template.totalCount != null) {
      const issued = await this.prisma.coupon.count({ where: { templateId: template.id } });
      if (issued >= template.totalCount) {
        await skip('兑换卡模板发放上限已用尽');
        return;
      }
    }

    // token 唯一冲突重新生成重试（镜像 SidebarCouponService.createWithRetry 模式，不跨模块引用）
    const expireAt = new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000);
    let created: { couponId: string; grantId: string; couponToken: string } | undefined;
    let lastErr: unknown;
    for (let i = 0; i < COUPON_TOKEN_RETRY_LIMIT; i++) {
      try {
        created = await this.prisma.$transaction(async (tx) => {
          const coupon = await tx.coupon.create({
            data: {
              templateId: template.id,
              userId: null, // 不领不入账：归属意图在发放单，领取时才绑 claimedUserId
              issuedVia: 'MARKETING',
              expireAt,
              token: randomBytes(16).toString('hex'),
            },
            select: { id: true, token: true },
          });
          const grant = await tx.couponGrant.create({
            data: { couponId: coupon.id, ownerUserId: subjectId, sourceChannel: 'MARKETING' },
            select: { id: true },
          });
          return { couponId: coupon.id, grantId: grant.id, couponToken: coupon.token };
        });
        break;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          lastErr = err; // token 撞车
          continue;
        }
        throw err;
      }
    }
    if (!created) throw lastErr ?? new Error('兑换卡发放失败');

    await this.prisma.marketingRun.update({
      where: { id: runId },
      data: {
        status: 'EXECUTED',
        grantRef: created.couponId,
        decision: { ...outcome.output, couponTemplateId: template.id },
      },
    });
    this.logger.log(
      `营销发卡（待领取）：策略「${strategy.name}」用户=${subjectId} ← 「${template.name}」（run=${runId} grant=${created.grantId}）`,
    );

    // 站外通知（best-effort，内部已降级不抛错）：KF 窗口内卡片 → 订阅消息兜底 → 留 PENDING
    await this.grantNotify.notifyGrant({
      grantId: created.grantId,
      userId: subjectId,
      couponToken: created.couponToken,
      templateName: template.name,
      coverImage: template.product?.coverImage ?? null,
      expireAt,
    });
  }

  /** SUGGEST_COUPON：校验模板可用 → SUGGESTED 建议行（发放动作在 sidebar REST 销售确认） */
  private async executeSuggestCoupon(
    strategy: MarketingStrategy,
    runId: string,
    subjectId: string,
    outcome: DecisionOutcome,
  ): Promise<void> {
    // M1/M2 固定用配置模板（aiAllowTemplateSwitch 的改选能力 M3 消费）
    const template = await this.prisma.couponTemplate.findFirst({
      where: { id: strategy.couponTemplateId ?? '', status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    if (!template) {
      await this.prisma.marketingRun.update({
        where: { id: runId },
        data: {
          status: 'SKIPPED',
          decision: {
            ...outcome.output,
            shouldGrant: false,
            skipReason: '兑换卡模板不存在、已下架或未启用',
          },
        },
      });
      return;
    }
    await this.prisma.marketingRun.update({
      where: { id: runId },
      data: {
        status: 'SUGGESTED',
        decision: { ...outcome.output, couponTemplateId: template.id },
      },
    });
    this.logger.log(
      `营销建议：策略「${strategy.name}」客户=${subjectId} 待销售确认（run=${runId}）`,
    );
  }

  /**
   * 是否存在欢迎券路径（存在则加好友券触达由欢迎流程独家承担）：
   * - 全局默认 WELCOME_DEFAULT_CARD 为 WELCOME_GIFT 或 COUPON（带 couponTemplateId）；或
   * - 存在 ACTIVE 活码其 welcomeCard 为 WELCOME_GIFT 或 COUPON（带 couponTemplateId）。
   */
  private async hasEnabledWelcomeDefault(): Promise<boolean> {
    const isBenefitCard = (card: ReturnType<typeof parseWelcomeCardConfig>) =>
      card?.kind === 'WELCOME_GIFT' || (card?.kind === 'COUPON' && Boolean(card.couponTemplateId));

    const globalCard = parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY));
    if (isBenefitCard(globalCard)) return true;
    const sceneTemplates = parseWelcomeSceneTemplates(
      this.settings.get(WELCOME_SCENE_TEMPLATES_KEY),
    );
    if (Object.values(sceneTemplates).some((tpl) => isBenefitCard(tpl?.card ?? null))) {
      return true;
    }
    const activeLiveCodes = await this.prisma.liveCode.findMany({
      where: { status: 'ACTIVE' },
      select: { welcomeCard: true },
    });
    return activeLiveCodes.some((lc) => isBenefitCard(parseWelcomeCardConfig(lc.welcomeCard)));
  }

  private async isFrequencyCapped(
    strategy: MarketingStrategy,
    subjectId: string,
  ): Promise<boolean> {
    const parsed = MarketingFrequencyCapSchema.nullable().safeParse(strategy.frequencyCap ?? null);
    if (!parsed.success || !parsed.data) return false;
    const { perUserCount, perUserWindowDays } = parsed.data;
    const since = new Date(Date.now() - perUserWindowDays * 24 * 60 * 60 * 1000);
    const count = await this.prisma.marketingRun.count({
      where: {
        strategyId: strategy.id,
        subjectId,
        createdAt: { gte: since },
        status: { notIn: ['SKIPPED', 'FAILED'] },
      },
    });
    if (count >= perUserCount) {
      this.logger.debug(
        `频控拦截：策略 ${strategy.id}(${strategy.name}) 主体=${subjectId} 窗口内已 ${count} 次`,
      );
      return true;
    }
    return false;
  }

  private async markRunFailed(runId: string, error: string): Promise<void> {
    await this.prisma.marketingRun
      .update({
        where: { id: runId },
        data: { status: 'FAILED', error: error.slice(0, 4000) },
      })
      .catch((err: Error) => this.logger.warn(`run ${runId} 标记失败状态时异常: ${err.message}`));
  }
}
