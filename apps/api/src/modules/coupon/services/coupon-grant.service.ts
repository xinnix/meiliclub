import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  CouponKind,
  CouponGrantBatchOutput,
  CouponGrantBatchResult,
  CouponGrantClaimOutput,
  CouponGrantPendingOutput,
  CouponGrantSummary,
} from '@meiliclub/shared';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { MarketingGrantNotifyService } from '../../marketing/services/marketing-grant-notify.service';
import { DISPLAY_ONLY_REJECT_MESSAGE } from '../../product/services/display-only.util';

/** 弹窗/通知承接均视为「待触达」：未领取且未关闭即继续可领 */
const PENDING_TOUCH_STATUSES = ['PENDING', 'POPPED', 'NOTIFIED', 'SKIPPED'] as const;

/** token 唯一冲突重试上限（镜像 marketing-engine/SidebarCouponService 模式） */
const COUPON_TOKEN_RETRY_LIMIT = 3;

/** 发放单联查券视图（pending/claim 输出映射共用；对齐 GRANT_COUPON_SELECT） */
interface GrantCouponView {
  id: string;
  token: string;
  expireAt: Date;
  claimedUserId: string | null;
  template: {
    name: string;
    kind: CouponKind;
    displayPriceFen: number;
    discountFen?: number;
    product: { name: string; coverImage: string | null } | null;
  };
}

/** 发放单 + 券摘要联查（pending/claim 共用输出映射） */
const GRANT_COUPON_SELECT = {
  id: true,
  token: true,
  status: true,
  expireAt: true,
  claimedUserId: true,
  template: {
    select: {
      name: true,
      kind: true,
      displayPriceFen: true,
      discountFen: true,
      product: { select: { name: true, coverImage: true } },
    },
  },
} as const;

/** 批量发放单用户跳过（用户不存在/上限不足），message 即结果 failReason */
class GrantSkipError extends Error {}

/** grantToOne 成功出参（grantId 仅内部流转供通知，不出契约） */
interface GrantOneOutcome {
  grantId: string;
  couponToken: string;
  hasPendingGrant: boolean;
}

/**
 * 券发放触达单（CouponGrant，item 35）：营销策略 GRANT_COUPON「不领不入账」的领取语义层。
 * 发放 = 营销引擎建券（userId=null）+ 建发放单（ownerUserId=归属意图）；本服务负责
 * 用户侧三动作：pending 待领取列表 / claim 领取入账 / displayed 弹窗回执，
 * 以及 admin 定向批量发放（grantToUsers，ADMIN_BATCH 通道，二期 item 43）。
 * SIDEBAR / WELCOME / STORE_CLAIM 三通道零改动，不产发放单。
 */
@Injectable()
export class CouponGrantService {
  private readonly logger = new Logger(CouponGrantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly grantNotify: MarketingGrantNotifyService,
  ) {}

  /** 我的待领取列表：未领取、未过期（EXPIRED 惰性——查询时过滤不物化），创建时间倒序；
   *  subscribeTmplId 供前端 requestSubscribeMessage 授权埋点（settings 未配置时为 null） */
  async pending(userId: string): Promise<CouponGrantPendingOutput> {
    const grants = await this.prisma.couponGrant.findMany({
      where: {
        ownerUserId: userId,
        touchStatus: { in: [...PENDING_TOUCH_STATUSES] },
        coupon: { status: 'ISSUED', expireAt: { gt: new Date() } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, coupon: { select: GRANT_COUPON_SELECT } },
    });
    return {
      grants: grants.map((g) => this.toSummary(g.id, g.coupon)),
      subscribeTmplId: this.settings.get('SUBSCRIBE_TMPL_COUPON') || null,
    };
  }

  /**
   * 领取入账：事务内绑 Coupon.claimedUserId + 发放单置 CLAIMED。
   * 校验：发放单存在、ownerUserId 非空则必须本人、未过期；幂等：已 CLAIMED 且是本人直接回执。
   * REDEEM 与 STORE_VISIT 都只绑 claimedUserId（门店选择/到店单沿用既有 claim 页链路）。
   */
  async claim(userId: string, grantId: string): Promise<CouponGrantClaimOutput> {
    const grant = await this.prisma.couponGrant.findUnique({
      where: { id: grantId },
      select: {
        id: true,
        ownerUserId: true,
        touchStatus: true,
        claimedAt: true,
        coupon: { select: GRANT_COUPON_SELECT },
      },
    });
    if (!grant) throw new NotFoundException('发放单不存在');
    if (grant.ownerUserId && grant.ownerUserId !== userId) {
      throw new ForbiddenException('该券不属于当前用户');
    }

    const now = new Date();
    // 幂等：已 CLAIMED 且是本人 → 直接回执（不报错）；被他人抢先才拒绝（v1 定向券到不了这里）
    if (grant.touchStatus === 'CLAIMED') {
      if (grant.coupon.claimedUserId === userId) {
        return this.toClaimOutput(grant.id, grant.coupon, grant.claimedAt ?? now);
      }
      throw new BadRequestException('该券已被领取');
    }
    if (grant.coupon.expireAt.getTime() <= now.getTime()) {
      throw new BadRequestException('该券已过期');
    }

    const claimedAt = await this.prisma.$transaction(async (tx) => {
      // 券已被兑换（KF 卡深链直达 redeem 页，兑换不经过本端点）→ 本人兑换则回填发放单
      if (grant.coupon.status === 'REDEEMED') {
        if (grant.coupon.claimedUserId && grant.coupon.claimedUserId !== userId) {
          throw new BadRequestException('该券已被领取');
        }
        await tx.couponGrant.update({
          where: { id: grant.id },
          data: { touchStatus: 'CLAIMED', claimedAt: now },
        });
        return now;
      }
      // 原子绑定：仅 ISSUED 未过期可绑（防并发双领/过期领取）
      const bound = await tx.coupon.updateMany({
        where: { id: grant.coupon.id, status: 'ISSUED', expireAt: { gt: now } },
        data: { claimedUserId: userId },
      });
      if (bound.count === 0) throw new BadRequestException('该券已过期或不可领取');
      await tx.couponGrant.updateMany({
        where: { id: grant.id, touchStatus: { not: 'CLAIMED' } },
        data: { touchStatus: 'CLAIMED', claimedAt: now },
      });
      return now;
    });

    this.logger.log(`券领取入账: grant=${grant.id} user=${userId} coupon=${grant.coupon.id}`);
    return this.toClaimOutput(grant.id, grant.coupon, claimedAt);
  }

  /** 弹窗展示回执：PENDING→POPPED、displayedAt 首次固化、displayCount 累计（NOTIFIED/SKIPPED 不降级） */
  async displayed(grantId: string, userId: string): Promise<void> {
    const grant = await this.prisma.couponGrant.findUnique({
      where: { id: grantId },
      select: { id: true, ownerUserId: true },
    });
    if (!grant) throw new NotFoundException('发放单不存在');
    if (grant.ownerUserId && grant.ownerUserId !== userId) {
      throw new ForbiddenException('该券不属于当前用户');
    }
    const now = new Date();
    await this.prisma.couponGrant.updateMany({
      where: { id: grant.id, touchStatus: 'PENDING' },
      data: { touchStatus: 'POPPED', displayedAt: now },
    });
    await this.prisma.couponGrant.update({
      where: { id: grant.id },
      data: { displayCount: { increment: 1 } },
    });
  }

  /**
   * admin 定向批量发券（ADMIN_BATCH 通道，二期 item 43）：
   * 模板不可用（非 ACTIVE/已删）→ 整批拒绝 fail-closed；单用户失败（不存在/上限不足）
   * → 逐人跳过 + 结果标注；同用户已有未领取券 → 允许发放但提示 hasPendingGrant。
   * 每张成功券发放后 best-effort 站外通知（复用营销通知链路，非阻塞）。
   */
  async grantToUsers(
    templateId: string,
    userIds: string[],
    adminId: string,
  ): Promise<CouponGrantBatchOutput> {
    // 去重去空（契约 zod 已限 500 上限，服务端双保险）
    const targets = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];

    // 模板 fail-closed：NotFoundBusinessException 双兼容 REST/tRPC 错误格式
    const template = await this.prisma.couponTemplate.findFirst({
      where: { id: templateId, status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        name: true,
        validDays: true,
        totalCount: true,
        product: {
          select: { coverImage: true, categoryRef: { select: { displayOnly: true } } },
        },
      },
    });
    if (!template) {
      throw new NotFoundBusinessException('CouponTemplate', templateId, ErrorCodes.NOT_FOUND);
    }
    if (template.product?.categoryRef?.displayOnly) {
      throw new BadRequestException(`${DISPLAY_ONLY_REJECT_MESSAGE}（不可发放兑换卡）`);
    }

    const expireAt = new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000);
    const results: CouponGrantBatchResult[] = [];
    for (const userId of targets) {
      try {
        const outcome = await this.grantToOne(
          template.id,
          template.totalCount,
          userId,
          adminId,
          expireAt,
        );
        results.push({
          userId,
          ok: true,
          couponToken: outcome.couponToken,
          ...(outcome.hasPendingGrant ? { hasPendingGrant: true } : {}),
        });
        // 站外通知（非阻塞）：内部全链路降级不抛错，不拖慢批量返回
        void this.grantNotify
          .notifyGrant({
            grantId: outcome.grantId,
            userId,
            couponToken: outcome.couponToken,
            templateName: template.name,
            coverImage: template.product?.coverImage ?? null,
            expireAt,
          })
          .catch(() => {});
      } catch (err) {
        if (!(err instanceof GrantSkipError)) {
          this.logger.warn(`批量发券单用户异常 user=${userId}: ${(err as Error).message}`);
        }
        results.push({
          userId,
          ok: false,
          failReason: err instanceof GrantSkipError ? err.message : '发放失败',
        });
      }
    }

    const granted = results.filter((r) => r.ok).length;
    return { results, granted, skipped: results.length - granted };
  }

  /**
   * 单用户发放：逐人校验（存在性/剩余上限）→ 事务内建券（userId=null）+ 发放单
   * （sourceRef=admin:<adminId> 审计串）。跳过场景抛 GrantSkipError（不建任何行）；
   * token 撞车 P2002 重试（镜像 marketing-engine）。
   */
  private async grantToOne(
    templateId: string,
    totalCount: number | null,
    userId: string,
    adminId: string,
    expireAt: Date,
  ): Promise<GrantOneOutcome> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new GrantSkipError('用户不存在');

    // 逐人检查剩余（含本批已发出的券，防批量内跨人超发）
    if (totalCount != null) {
      const issued = await this.prisma.coupon.count({ where: { templateId } });
      if (issued >= totalCount) throw new GrantSkipError('兑换卡模板发放上限已用尽');
    }

    // 同用户已有未领取券 → 允许发放但结果提示（弹窗队列会两张连弹）
    const pendingGrant = await this.prisma.couponGrant.findFirst({
      where: { ownerUserId: userId, touchStatus: { in: [...PENDING_TOUCH_STATUSES] } },
      select: { id: true },
    });

    let lastErr: unknown;
    for (let i = 0; i < COUPON_TOKEN_RETRY_LIMIT; i++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const coupon = await tx.coupon.create({
            data: {
              templateId,
              userId: null, // 不领不入账：归属意图在发放单，领取时才绑 claimedUserId
              issuedVia: 'ADMIN_BATCH',
              expireAt,
              token: randomBytes(16).toString('hex'),
            },
            select: { id: true, token: true },
          });
          const grant = await tx.couponGrant.create({
            data: {
              couponId: coupon.id,
              ownerUserId: userId,
              sourceChannel: 'ADMIN_BATCH',
              sourceRef: `admin:${adminId}`,
            },
            select: { id: true },
          });
          return {
            grantId: grant.id,
            couponToken: coupon.token,
            hasPendingGrant: !!pendingGrant,
          };
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          lastErr = err; // token 撞车
          continue;
        }
        throw err;
      }
    }
    throw new Error('兑换卡发放失败');
  }

  private toSummary(
    grantId: string,
    coupon: Omit<GrantCouponView, 'id' | 'token'>,
  ): CouponGrantSummary {
    return {
      grantId,
      kind: coupon.template.kind,
      templateName: coupon.template.name,
      productName: coupon.template.product?.name ?? coupon.template.name,
      displayPriceFen:
        coupon.template.kind === 'MALL_DISCOUNT'
          ? (coupon.template.discountFen ?? coupon.template.displayPriceFen)
          : coupon.template.displayPriceFen,
      coverImage: coupon.template.product?.coverImage ?? null,
      expireAt: coupon.expireAt.toISOString(),
    };
  }

  private toClaimOutput(
    grantId: string,
    coupon: GrantCouponView,
    claimedAt: Date,
  ): CouponGrantClaimOutput {
    return {
      ...this.toSummary(grantId, coupon),
      couponId: coupon.id,
      couponToken: coupon.token,
      claimedAt: claimedAt.toISOString(),
    };
  }
}
