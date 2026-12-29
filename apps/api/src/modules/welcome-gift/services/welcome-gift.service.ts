import { randomBytes } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  type CreateWelcomeGiftPackInput,
  type UpdateWelcomeGiftPackInput,
  type WelcomeGiftClaimStatus,
  type WelcomeGiftPackStatus,
  type WelcomeGiftSkippedItem,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions';
import {
  computeCouponExpireAt,
  parseStringIdList,
} from '../../product/services/coupon-discount.util';

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_RETRY_LIMIT = 3;

export const WELCOME_GIFT_ERRORS = {
  PACK_NOT_FOUND: 'WELCOME_GIFT_PACK_NOT_FOUND',
  PACK_INACTIVE: 'WELCOME_GIFT_PACK_INACTIVE',
  PACK_OUT_OF_WINDOW: 'WELCOME_GIFT_PACK_OUT_OF_WINDOW',
  PACK_NO_ITEMS: 'WELCOME_GIFT_PACK_NO_ITEMS',
  PACK_HAS_CLAIMS: 'WELCOME_GIFT_PACK_HAS_CLAIMS',
  TEMPLATE_NOT_FOUND: 'WELCOME_GIFT_TEMPLATE_NOT_FOUND',
  ALREADY_CLAIMED: 'WELCOME_GIFT_ALREADY_CLAIMED',
  INELIGIBLE: 'WELCOME_GIFT_INELIGIBLE',
  PHONE_REQUIRED: 'WELCOME_GIFT_PHONE_REQUIRED',
  PHONE_ALREADY_CLAIMED: 'WELCOME_GIFT_PHONE_ALREADY_CLAIMED',
  ALL_UNAVAILABLE: 'WELCOME_GIFT_ALL_UNAVAILABLE',
} as const;

function advisoryLockKey(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

const PACK_ITEMS_INCLUDE = {
  items: {
    orderBy: [{ sort: 'asc' as const }, { id: 'asc' as const }],
    include: {
      couponTemplate: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              priceFen: true,
              coverImage: true,
              status: true,
              categoryRef: { select: { displayOnly: true } },
            },
          },
          serviceItem: {
            select: { id: true, name: true, coverImage: true, priceFen: true },
          },
          _count: { select: { coupons: true } },
        },
      },
    },
  },
  _count: { select: { claims: true } },
} satisfies Prisma.WelcomeGiftPackInclude;

@Injectable()
export class WelcomeGiftService {
  private readonly logger = new Logger(WelcomeGiftService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ─── 管理端 CRUD ─────────────────────────────────────────────

  async list(params?: {
    page?: number;
    pageSize?: number;
    status?: WelcomeGiftPackStatus;
    search?: string;
  }) {
    const page = params?.page ?? 1;
    const pageSize = params?.pageSize ?? 20;
    const where: Prisma.WelcomeGiftPackWhereInput = {};
    if (params?.status) where.status = params.status;
    if (params?.search?.trim()) {
      const q = params.search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.welcomeGiftPack.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        include: PACK_ITEMS_INCLUDE,
      }),
      this.prisma.welcomeGiftPack.count({ where }),
    ]);

    return {
      items: items.map((p) => this.formatAdminPack(p)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getOne(id: string) {
    const pack = await this.prisma.welcomeGiftPack.findUnique({
      where: { id },
      include: PACK_ITEMS_INCLUDE,
    });
    if (!pack) {
      throw new BusinessException({
        message: '新人礼活动不存在',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NOT_FOUND,
        statusCode: 404,
      });
    }
    return this.formatAdminPack(pack);
  }

  async create(input: CreateWelcomeGiftPackInput) {
    await this.assertTemplatesExist((input.items ?? []).map((i) => i.couponTemplateId));
    const created = await this.prisma.$transaction(async (tx) => {
      const pack = await tx.welcomeGiftPack.create({
        data: {
          name: input.name,
          title: input.title,
          subtitle: input.subtitle ?? null,
          coverImage: input.coverImage ?? null,
          status: input.status ?? 'DRAFT',
          eligibilityMode: input.eligibilityMode ?? 'ONCE_EVER',
          eligibilityDays:
            input.eligibilityMode === 'REGISTERED_WITHIN_DAYS'
              ? (input.eligibilityDays ?? 7)
              : null,
          requirePhone: input.requirePhone ?? false,
          showHomePopup: input.showHomePopup ?? true,
          showHomeEntry: input.showHomeEntry ?? true,
          startAt: input.startAt ?? null,
          endAt: input.endAt ?? null,
        },
      });
      if (input.items?.length) {
        await tx.welcomeGiftPackItem.createMany({
          data: input.items.map((item, idx) => ({
            packId: pack.id,
            couponTemplateId: item.couponTemplateId,
            quantity: item.quantity ?? 1,
            sort: item.sort ?? idx,
          })),
        });
      }
      return tx.welcomeGiftPack.findUniqueOrThrow({
        where: { id: pack.id },
        include: PACK_ITEMS_INCLUDE,
      });
    });
    return this.formatAdminPack(created);
  }

  async update(id: string, input: UpdateWelcomeGiftPackInput) {
    const existing = await this.prisma.welcomeGiftPack.findUnique({
      where: { id },
      include: { items: { select: { id: true } } },
    });
    if (!existing) {
      throw new BusinessException({
        message: '新人礼活动不存在',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (input.items) {
      await this.assertTemplatesExist(input.items.map((i) => i.couponTemplateId));
    }

    const nextStatus = input.status ?? existing.status;
    const nextItemCount = input.items ? input.items.length : existing.items.length;
    if (nextStatus === 'ACTIVE' && nextItemCount === 0) {
      throw new BusinessException({
        message: '启用新人礼前请至少配置 1 张券模板',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NO_ITEMS,
      });
    }

    const nextMode = input.eligibilityMode ?? existing.eligibilityMode;
    const nextDays =
      nextMode === 'REGISTERED_WITHIN_DAYS'
        ? (input.eligibilityDays ?? existing.eligibilityDays ?? 7)
        : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.welcomeGiftPack.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
          ...(input.coverImage !== undefined ? { coverImage: input.coverImage } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.eligibilityMode !== undefined
            ? { eligibilityMode: input.eligibilityMode }
            : {}),
          eligibilityDays: nextDays,
          ...(input.requirePhone !== undefined ? { requirePhone: input.requirePhone } : {}),
          ...(input.showHomePopup !== undefined ? { showHomePopup: input.showHomePopup } : {}),
          ...(input.showHomeEntry !== undefined ? { showHomeEntry: input.showHomeEntry } : {}),
          ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
          ...(input.endAt !== undefined ? { endAt: input.endAt } : {}),
        },
      });
      if (input.items !== undefined) {
        await tx.welcomeGiftPackItem.deleteMany({ where: { packId: id } });
        if (input.items.length > 0) {
          await tx.welcomeGiftPackItem.createMany({
            data: input.items.map((item, idx) => ({
              packId: id,
              couponTemplateId: item.couponTemplateId,
              quantity: item.quantity ?? 1,
              sort: item.sort ?? idx,
            })),
          });
        }
      }
      return tx.welcomeGiftPack.findUniqueOrThrow({
        where: { id },
        include: PACK_ITEMS_INCLUDE,
      });
    });

    return this.formatAdminPack(updated);
  }

  async setStatus(id: string, status: WelcomeGiftPackStatus) {
    const existing = await this.prisma.welcomeGiftPack.findUnique({
      where: { id },
      include: { items: { select: { id: true } } },
    });
    if (!existing) {
      throw new BusinessException({
        message: '新人礼活动不存在',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (status === 'ACTIVE' && existing.items.length === 0) {
      throw new BusinessException({
        message: '启用新人礼前请至少配置 1 张券模板',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NO_ITEMS,
      });
    }
    const updated = await this.prisma.welcomeGiftPack.update({
      where: { id },
      data: { status },
      include: PACK_ITEMS_INCLUDE,
    });
    return this.formatAdminPack(updated);
  }

  async remove(id: string) {
    const existing = await this.prisma.welcomeGiftPack.findUnique({
      where: { id },
      include: { _count: { select: { claims: true } } },
    });
    if (!existing) {
      throw new BusinessException({
        message: '新人礼活动不存在',
        errorCode: WELCOME_GIFT_ERRORS.PACK_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (existing._count.claims > 0) {
      throw new BusinessException({
        message: '该新人礼已有用户领取记录，不可删除，请改为「归档停用」',
        errorCode: WELCOME_GIFT_ERRORS.PACK_HAS_CLAIMS,
      });
    }
    await this.prisma.welcomeGiftPack.delete({ where: { id } });
    return { id };
  }

  async listClaims(params: { packId?: string; page?: number; pageSize?: number; search?: string }) {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const where: Prisma.WelcomeGiftClaimWhereInput = {};
    if (params.packId) where.packId = params.packId;
    if (params.search?.trim()) {
      const q = params.search.trim();
      where.OR = [
        { phone: { contains: q } },
        { user: { nickname: { contains: q, mode: 'insensitive' } } },
        { user: { username: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.welcomeGiftClaim.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { claimedAt: 'desc' },
        include: {
          pack: { select: { id: true, name: true, title: true } },
          user: { select: { id: true, nickname: true, username: true, phone: true, avatar: true } },
        },
      }),
      this.prisma.welcomeGiftClaim.count({ where }),
    ]);

    return {
      items: items.map((row) => ({
        id: row.id,
        packId: row.packId,
        packName: row.pack.name,
        packTitle: row.pack.title,
        userId: row.userId,
        userNickname: row.user.nickname ?? row.user.username ?? '顾客',
        userPhone: row.phone ?? row.user.phone ?? null,
        userAvatar: row.user.avatar ?? null,
        source: row.source,
        couponIds: Array.isArray(row.couponIds) ? (row.couponIds as string[]) : [],
        couponCount: Array.isArray(row.couponIds) ? row.couponIds.length : 0,
        skippedItems: Array.isArray(row.skippedItems)
          ? (row.skippedItems as unknown as WelcomeGiftSkippedItem[])
          : [],
        claimedAt: row.claimedAt.toISOString(),
      })),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  // ─── 小程序端：公开预览 / 状态查询 / 一键领取 ────────────────

  /**
   * 获取当前启用新人礼（支持未登录公开访问；若传入 userId 则同步计算领取资格、已领券清单与绑定门店）。
   */
  async getActivePack(userId: string | null, packId?: string) {
    const now = new Date();
    const pack = packId
      ? await this.prisma.welcomeGiftPack.findUnique({
          where: { id: packId },
          include: PACK_ITEMS_INCLUDE,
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
          include: PACK_ITEMS_INCLUDE,
        });

    if (!pack) {
      return { pack: null, claimStatus: null, claim: null, boundStoreId: null };
    }

    const existingClaim = userId
      ? await this.prisma.welcomeGiftClaim.findUnique({
          where: { packId_userId: { packId: pack.id, userId } },
        })
      : null;

    // 指定 packId 且已非 ACTIVE 且用户未曾领过：仍不可领，按无活跃包处理
    const inWindow =
      (!pack.startAt || pack.startAt.getTime() <= now.getTime()) &&
      (!pack.endAt || pack.endAt.getTime() > now.getTime());
    if ((pack.status !== 'ACTIVE' || !inWindow) && !existingClaim) {
      return { pack: null, claimStatus: null, claim: null, boundStoreId: null };
    }

    const scopeMaps = await this.loadScopeMaps(pack.items.map((i) => i.couponTemplate));
    const packView = {
      id: pack.id,
      name: pack.name,
      title: pack.title,
      subtitle: pack.subtitle,
      coverImage: pack.coverImage,
      status: pack.status,
      eligibilityMode: pack.eligibilityMode,
      eligibilityDays: pack.eligibilityDays,
      requirePhone: pack.requirePhone,
      showHomePopup: pack.showHomePopup,
      showHomeEntry: pack.showHomeEntry,
      startAt: pack.startAt?.toISOString() ?? null,
      endAt: pack.endAt?.toISOString() ?? null,
      items: pack.items.map((item) => {
        const t = item.couponTemplate;
        const { summary, firstProductSlug } = this.describeScope(t, scopeMaps);
        const remaining =
          t.totalCount == null ? null : Math.max(0, t.totalCount - t._count.coupons);
        const available =
          !t.deletedAt &&
          t.status === 'ACTIVE' &&
          (remaining === null || remaining >= item.quantity) &&
          !(t.validityType === 'FIXED_RANGE' && t.validEndAt && t.validEndAt <= now);
        return {
          id: item.id,
          couponTemplateId: item.couponTemplateId,
          quantity: item.quantity,
          sort: item.sort,
          available,
          template: {
            id: t.id,
            name: t.name,
            kind: t.kind,
            discountFen: t.discountFen,
            minOrderFen: t.minOrderFen,
            displayPriceFen: t.displayPriceFen,
            applyScopeType: t.applyScopeType,
            applyScopeSummary: summary,
            firstProductSlug,
            validityType: t.validityType,
            validDays: t.validDays,
            validStartAt: t.validStartAt?.toISOString() ?? null,
            validEndAt: t.validEndAt?.toISOString() ?? null,
            productName: t.product?.name ?? t.serviceItem?.name ?? null,
            coverImage: t.product?.coverImage ?? t.serviceItem?.coverImage ?? null,
            serviceItemId: t.serviceItemId,
          },
        };
      }),
    };

    if (!userId) {
      return { pack: packView, claimStatus: null, claim: null, boundStoreId: null };
    }

    const [user, binding] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, phone: true, createdAt: true },
      }),
      this.prisma.channelBinding.findFirst({
        where: { userId, status: 'ACTIVE' },
        select: { storeId: true },
      }),
    ]);

    if (existingClaim) {
      const couponIds = Array.isArray(existingClaim.couponIds)
        ? (existingClaim.couponIds as string[])
        : [];
      const coupons = await this.loadClaimedCouponSummaries(couponIds);
      return {
        pack: packView,
        claimStatus: 'CLAIMED' as WelcomeGiftClaimStatus,
        claim: {
          id: existingClaim.id,
          claimedAt: existingClaim.claimedAt.toISOString(),
          source: existingClaim.source,
          coupons,
          skipped: Array.isArray(existingClaim.skippedItems)
            ? (existingClaim.skippedItems as unknown as WelcomeGiftSkippedItem[])
            : [],
        },
        boundStoreId: binding?.storeId ?? null,
      };
    }

    let claimStatus: WelcomeGiftClaimStatus = 'ELIGIBLE';
    if (!user) {
      claimStatus = 'INELIGIBLE';
    } else if (!(await this.checkEligibility(this.prisma, pack, user, now))) {
      claimStatus = 'INELIGIBLE';
    } else if (pack.requirePhone) {
      if (!user.phone) {
        claimStatus = 'PHONE_REQUIRED';
      } else {
        const phoneClaim = await this.prisma.welcomeGiftClaim.findFirst({
          where: { packId: pack.id, phone: user.phone },
          select: { id: true },
        });
        if (phoneClaim) claimStatus = 'INELIGIBLE';
      }
    }

    return {
      pack: packView,
      claimStatus,
      claim: null,
      boundStoreId: binding?.storeId ?? null,
    };
  }

  /**
   * 一键领取新人礼：
   * - 单事务 + 咨询锁防并发重领；
   * - 按资格模式（默认 ONCE_EVER）与可选手机号防刷校验；
   * - 逐项发券：单张子券停用/缺货/超限 → 跳过并记入 skipped；若全部不可发（0 张）则拒绝且不落领取记录。
   * - STORE_VISIT 券先入包不选店（claimedStoreId=null, fulfillOrderId=null），有效期自领包时刻固化。
   */
  async claimPack(userId: string, packId: string, source = 'DIRECT') {
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey(`welcome_gift:${packId}:${userId}`)})`;

      const pack = await tx.welcomeGiftPack.findUnique({
        where: { id: packId },
        include: PACK_ITEMS_INCLUDE,
      });
      if (!pack) {
        throw new BusinessException({
          message: '新人礼活动不存在',
          errorCode: WELCOME_GIFT_ERRORS.PACK_NOT_FOUND,
          statusCode: 404,
        });
      }
      if (pack.status !== 'ACTIVE') {
        throw new BusinessException({
          message: '该新人礼活动暂未开启或已结束',
          errorCode: WELCOME_GIFT_ERRORS.PACK_INACTIVE,
        });
      }
      if (
        (pack.startAt && pack.startAt.getTime() > now.getTime()) ||
        (pack.endAt && pack.endAt.getTime() <= now.getTime())
      ) {
        throw new BusinessException({
          message: '不在新人礼活动有效期内',
          errorCode: WELCOME_GIFT_ERRORS.PACK_OUT_OF_WINDOW,
        });
      }

      const existing = await tx.welcomeGiftClaim.findUnique({
        where: { packId_userId: { packId: pack.id, userId } },
      });
      if (existing) {
        throw new BusinessException({
          message: '你已经领取过该新人礼啦，请前往券包查看',
          errorCode: WELCOME_GIFT_ERRORS.ALREADY_CLAIMED,
        });
      }

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, phone: true, createdAt: true },
      });
      if (!user) {
        throw new BusinessException({
          message: '用户信息异常，请重新登录',
          errorCode: WELCOME_GIFT_ERRORS.INELIGIBLE,
        });
      }

      const eligible = await this.checkEligibility(tx, pack, user, now);
      if (!eligible) {
        throw new BusinessException({
          message: '当前账号不符合该新人礼领取条件',
          errorCode: WELCOME_GIFT_ERRORS.INELIGIBLE,
        });
      }

      if (pack.requirePhone) {
        if (!user.phone) {
          throw new BusinessException({
            message: '请先绑定微信手机号后再领取新人礼',
            errorCode: WELCOME_GIFT_ERRORS.PHONE_REQUIRED,
          });
        }
        const phoneDup = await tx.welcomeGiftClaim.findFirst({
          where: { packId: pack.id, phone: user.phone },
          select: { id: true },
        });
        if (phoneDup) {
          throw new BusinessException({
            message: '该手机号已领取过本新人礼',
            errorCode: WELCOME_GIFT_ERRORS.PHONE_ALREADY_CLAIMED,
          });
        }
      }

      const createdCouponIds: string[] = [];
      const skipped: WelcomeGiftSkippedItem[] = [];

      for (const item of pack.items) {
        const tpl = item.couponTemplate;
        if (!tpl || tpl.deletedAt || tpl.status !== 'ACTIVE') {
          skipped.push({
            couponTemplateId: item.couponTemplateId,
            templateName: tpl?.name ?? '未知优惠券',
            reason: '券模板已停用',
          });
          continue;
        }
        if (tpl.validityType === 'FIXED_RANGE' && (!tpl.validEndAt || tpl.validEndAt <= now)) {
          skipped.push({
            couponTemplateId: tpl.id,
            templateName: tpl.name,
            reason: '该券已过活动有效期',
          });
          continue;
        }
        if (tpl.kind === 'REDEEM') {
          if (
            !tpl.product ||
            tpl.product.status !== 'ACTIVE' ||
            tpl.product.categoryRef?.displayOnly
          ) {
            skipped.push({
              couponTemplateId: tpl.id,
              templateName: tpl.name,
              reason: '兑换商品已下架或不可兑换',
            });
            continue;
          }
        }
        if (tpl.totalCount != null) {
          const issued = await tx.coupon.count({ where: { templateId: tpl.id } });
          if (issued + item.quantity > tpl.totalCount) {
            skipped.push({
              couponTemplateId: tpl.id,
              templateName: tpl.name,
              reason: '该券库存已领完',
            });
            continue;
          }
        }
        if (tpl.perUserLimit > 0) {
          const userOwned = await tx.coupon.count({
            where: {
              templateId: tpl.id,
              OR: [{ claimedUserId: userId }, { userId }],
              status: { in: ['ISSUED', 'REDEEMED'] },
            },
          });
          if (userOwned + item.quantity > tpl.perUserLimit) {
            skipped.push({
              couponTemplateId: tpl.id,
              templateName: tpl.name,
              reason: '已达该券每人限领上限',
            });
            continue;
          }
        }

        const expireAt = computeCouponExpireAt(tpl, now);
        for (let q = 0; q < item.quantity; q++) {
          const coupon = await this.createCouponWithRetry(tx, {
            templateId: tpl.id,
            claimedUserId: userId,
            expireAt,
            issuedVia: 'WELCOME_GIFT',
          });
          createdCouponIds.push(coupon.id);
        }
      }

      // 全部子券均不可发：拒绝领取、不落 WelcomeGiftClaim，避免浪费用户资格
      if (createdCouponIds.length === 0) {
        throw new BusinessException({
          message: '当前新人礼券已全部领完或暂不可用，请稍后再试',
          errorCode: WELCOME_GIFT_ERRORS.ALL_UNAVAILABLE,
        });
      }

      const claim = await tx.welcomeGiftClaim.create({
        data: {
          packId: pack.id,
          userId,
          phone: user.phone ?? null,
          source: source || 'DIRECT',
          couponIds: createdCouponIds,
          ...(skipped.length > 0
            ? { skippedItems: skipped as unknown as Prisma.InputJsonValue }
            : {}),
        },
      });

      return { claimId: claim.id, packId: pack.id, couponIds: createdCouponIds, skipped };
    });

    const coupons = await this.loadClaimedCouponSummaries(result.couponIds);
    this.logger.log(
      `新人礼一键领取成功: pack=${result.packId} user=${userId} issued=${coupons.length} skipped=${result.skipped.length} source=${source}`,
    );

    return {
      claimId: result.claimId,
      packId: result.packId,
      coupons,
      skipped: result.skipped,
    };
  }

  // ─── 内部辅助 ────────────────────────────────────────────────

  /** 资格校验（策略分支清晰可扩展：ONCE_EVER / NO_PAID_ORDER / REGISTERED_WITHIN_DAYS） */
  private async checkEligibility(
    db: Prisma.TransactionClient | PrismaService,
    pack: { eligibilityMode: string; eligibilityDays: number | null },
    user: { id: string; createdAt: Date },
    now: Date,
  ): Promise<boolean> {
    if (pack.eligibilityMode === 'ONCE_EVER') return true;
    if (pack.eligibilityMode === 'NO_PAID_ORDER') {
      const paidCashCount = await db.order.count({
        where: {
          userId: user.id,
          paidAt: { not: null },
          totalAmountFen: { gt: 0 },
          source: { notIn: ['COUPON_REDEEM', 'STORE_COUPON', 'POINTS_REDEEM'] },
        },
      });
      return paidCashCount === 0;
    }
    if (pack.eligibilityMode === 'REGISTERED_WITHIN_DAYS') {
      const days = pack.eligibilityDays ?? 7;
      return now.getTime() - user.createdAt.getTime() <= days * DAY_MS;
    }
    return true;
  }

  private async createCouponWithRetry(
    tx: Prisma.TransactionClient,
    data: {
      templateId: string;
      claimedUserId: string;
      expireAt: Date;
      issuedVia: string;
    },
  ) {
    let lastErr: unknown;
    for (let i = 0; i < TOKEN_RETRY_LIMIT; i++) {
      try {
        return await tx.coupon.create({
          data: {
            token: randomBytes(16).toString('hex'),
            templateId: data.templateId,
            claimedUserId: data.claimedUserId,
            claimedStoreId: null,
            fulfillOrderId: null,
            status: 'ISSUED',
            expireAt: data.expireAt,
            issuedVia: data.issuedVia,
          },
          select: { id: true, token: true },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          lastErr = err;
          continue;
        }
        throw err;
      }
    }
    throw lastErr ?? new Error('生成优惠券失败');
  }

  private async loadClaimedCouponSummaries(couponIds: string[]) {
    if (!couponIds.length) return [];
    const coupons = await this.prisma.coupon.findMany({
      where: { id: { in: couponIds } },
      include: {
        template: {
          include: {
            product: { select: { id: true, name: true, slug: true, coverImage: true } },
            serviceItem: { select: { id: true, name: true, coverImage: true } },
          },
        },
      },
    });
    const byId = new Map(coupons.map((c) => [c.id, c]));
    const ordered = couponIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
    const scopeMaps = await this.loadScopeMaps(ordered.map((c) => c.template));

    return ordered.map((c) => {
      const t = c.template;
      const { summary, firstProductSlug } = this.describeScope(t, scopeMaps);
      return {
        id: c.id,
        token: c.token,
        templateId: c.templateId,
        kind: t.kind,
        couponName: t.name,
        status: c.status,
        expireAt: c.expireAt.toISOString(),
        validStartAt: t.validStartAt?.toISOString() ?? null,
        discountFen: t.discountFen,
        minOrderFen: t.minOrderFen,
        displayPriceFen: t.displayPriceFen,
        applyScopeType: t.applyScopeType,
        applyScopeSummary: summary,
        firstProductSlug,
        productName: t.product?.name ?? t.serviceItem?.name ?? null,
        coverImage: t.product?.coverImage ?? t.serviceItem?.coverImage ?? null,
        serviceItemId: t.serviceItemId ?? null,
        storeVisitOrderId: c.fulfillOrderId ?? null,
      };
    });
  }

  private async loadScopeMaps(
    templates: Array<{
      kind: string;
      applyScopeType: string;
      applyScopeIds: Prisma.JsonValue | null;
    }>,
  ) {
    const productIds = new Set<string>();
    const categoryIds = new Set<string>();
    for (const t of templates) {
      if (t.kind !== 'MALL_DISCOUNT') continue;
      const ids = parseStringIdList(t.applyScopeIds);
      if (t.applyScopeType === 'PRODUCT') ids.forEach((id) => productIds.add(id));
      if (t.applyScopeType === 'CATEGORY') ids.forEach((id) => categoryIds.add(id));
    }
    const [products, categories] = await Promise.all([
      productIds.size
        ? this.prisma.product.findMany({
            where: { id: { in: [...productIds] }, deletedAt: null },
            select: { id: true, name: true, slug: true, status: true },
          })
        : Promise.resolve([]),
      categoryIds.size
        ? this.prisma.productCategory.findMany({
            where: { id: { in: [...categoryIds] }, deletedAt: null },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    return {
      productById: new Map(products.map((p) => [p.id, p])),
      categoryById: new Map(categories.map((c) => [c.id, c])),
    };
  }

  private describeScope(
    t: {
      kind: string;
      applyScopeType: string;
      applyScopeIds: Prisma.JsonValue | null;
      product?: { name?: string | null; slug?: string | null } | null;
      serviceItem?: { name?: string | null } | null;
    },
    maps: {
      productById: Map<string, { id: string; name: string; slug: string; status: string }>;
      categoryById: Map<string, { id: string; name: string }>;
    },
  ): { summary: string | null; firstProductSlug: string | null } {
    if (t.kind === 'STORE_VISIT') {
      return {
        summary: t.serviceItem?.name ? `到店体验：${t.serviceItem.name}` : '到店体验护肤服务',
        firstProductSlug: null,
      };
    }
    if (t.kind === 'REDEEM') {
      return {
        summary: t.product?.name ? `0 元兑换「${t.product.name}」` : '0 元兑换指定商品',
        firstProductSlug: t.product?.slug ?? null,
      };
    }
    const ids = parseStringIdList(t.applyScopeIds);
    if (t.applyScopeType === 'ALL') {
      return { summary: '全场商品可用', firstProductSlug: null };
    }
    if (t.applyScopeType === 'CATEGORY') {
      const names = ids
        .map((id) => maps.categoryById.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      return {
        summary:
          names.length > 0
            ? `限「${names.slice(0, 2).join('、')}${names.length > 2 ? ` 等${names.length}类` : ''}」可用`
            : '指定分类商品可用',
        firstProductSlug: null,
      };
    }
    const matched = ids
      .map((id) => maps.productById.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    const activeFirst = matched.find((p) => p.status === 'ACTIVE') ?? matched[0];
    return {
      summary:
        matched.length === 1
          ? `限「${matched[0].name}」可用`
          : matched.length > 1
            ? `限「${matched[0].name}」等 ${matched.length} 款商品可用`
            : '指定商品可用',
      firstProductSlug: activeFirst?.slug ?? null,
    };
  }

  private async assertTemplatesExist(templateIds: string[]) {
    if (!templateIds.length) return;
    const unique = [...new Set(templateIds)];
    const found = await this.prisma.couponTemplate.findMany({
      where: { id: { in: unique }, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== unique.length) {
      throw new BusinessException({
        message: '包含不存在或已删除的券模板',
        errorCode: WELCOME_GIFT_ERRORS.TEMPLATE_NOT_FOUND,
      });
    }
  }

  private formatAdminPack(
    pack: Prisma.WelcomeGiftPackGetPayload<{ include: typeof PACK_ITEMS_INCLUDE }>,
  ) {
    return {
      id: pack.id,
      name: pack.name,
      title: pack.title,
      subtitle: pack.subtitle,
      coverImage: pack.coverImage,
      status: pack.status,
      eligibilityMode: pack.eligibilityMode,
      eligibilityDays: pack.eligibilityDays,
      requirePhone: pack.requirePhone,
      showHomePopup: pack.showHomePopup,
      showHomeEntry: pack.showHomeEntry,
      startAt: pack.startAt,
      endAt: pack.endAt,
      createdAt: pack.createdAt,
      updatedAt: pack.updatedAt,
      claimsCount: pack._count.claims,
      items: pack.items.map((item) => {
        const t = item.couponTemplate;
        const issuedCount = t._count.coupons;
        return {
          id: item.id,
          couponTemplateId: item.couponTemplateId,
          quantity: item.quantity,
          sort: item.sort,
          template: {
            id: t.id,
            name: t.name,
            kind: t.kind,
            status: t.status,
            discountFen: t.discountFen,
            minOrderFen: t.minOrderFen,
            displayPriceFen: t.displayPriceFen,
            applyScopeType: t.applyScopeType,
            totalCount: t.totalCount,
            issuedCount,
            remaining: t.totalCount == null ? null : Math.max(0, t.totalCount - issuedCount),
            validDays: t.validDays,
            validityType: t.validityType,
            validStartAt: t.validStartAt,
            validEndAt: t.validEndAt,
            productName: t.product?.name ?? t.serviceItem?.name ?? null,
          },
        };
      }),
    };
  }
}
