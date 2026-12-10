import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  CouponKind,
  CouponGrantClaimOutput,
  CouponGrantPendingOutput,
  CouponGrantSummary,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 弹窗/通知承接均视为「待触达」：未领取且未关闭即继续可领 */
const PENDING_TOUCH_STATUSES = ['PENDING', 'POPPED', 'NOTIFIED', 'SKIPPED'] as const;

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
    product: { name: string; coverImage: string | null };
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
      product: { select: { name: true, coverImage: true } },
    },
  },
} as const;

/**
 * 券发放触达单（CouponGrant，item 35）：营销策略 GRANT_COUPON「不领不入账」的领取语义层。
 * 发放 = 营销引擎建券（userId=null）+ 建发放单（ownerUserId=归属意图）；本服务只负责
 * 用户侧三动作：pending 待领取列表 / claim 领取入账 / displayed 弹窗回执。
 * SIDEBAR / WELCOME / STORE_CLAIM 三通道零改动，不产发放单。
 */
@Injectable()
export class CouponGrantService {
  private readonly logger = new Logger(CouponGrantService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 我的待领取列表：未领取、未过期（EXPIRED 惰性——查询时过滤不物化），创建时间倒序 */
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

  private toSummary(
    grantId: string,
    coupon: Omit<GrantCouponView, 'id' | 'token'>,
  ): CouponGrantSummary {
    return {
      grantId,
      kind: coupon.template.kind,
      templateName: coupon.template.name,
      productName: coupon.template.product.name,
      displayPriceFen: coupon.template.displayPriceFen,
      coverImage: coupon.template.product.coverImage,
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
