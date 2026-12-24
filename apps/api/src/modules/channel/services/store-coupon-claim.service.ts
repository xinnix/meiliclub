import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Prisma } from '@meiliclub/database';
import {
  STORE_VISIT_CODE_SECRET_KEY,
  createStoreVisitToken,
  type ClaimStoreCouponInput,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions';
import { OrderNoService } from '../../../common/order-no.service';
import { resolveOrderAttributionSnapshot } from '../../../common/order-attribution.helper';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import { ChannelBindingService } from './channel-binding.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export const STORE_COUPON_ERRORS = {
  TEMPLATE_NOT_FOUND: 'STORE_COUPON_TEMPLATE_NOT_FOUND',
  TEMPLATE_NOT_CLAIMABLE: 'STORE_COUPON_TEMPLATE_NOT_CLAIMABLE',
  STORE_UNAVAILABLE: 'STORE_COUPON_STORE_UNAVAILABLE',
  STORE_OUT_OF_SCOPE: 'STORE_COUPON_STORE_OUT_OF_SCOPE',
  LIMIT_REACHED: 'STORE_COUPON_LIMIT_REACHED',
  CLAIM_CONFLICT: 'STORE_COUPON_CLAIM_CONFLICT',
  SECRET_MISSING: 'STORE_COUPON_SECRET_MISSING',
} as const;

/** 领取事务的进程外互斥键（Postgres advisory lock，防并发双领） */
function advisoryLockKey(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

/**
 * 到店券领取（A-P3 / C2，方案 §五「领取事务」）。
 *
 * 单事务完成：校验模板/门店范围 → 建/补 ChannelBinding 门店槽位 →
 * Coupon 落库（expireAt=now+validDays、issuedVia=STORE_CLAIM）→
 * 0 元到店单（STORE_COUPON / 建单即 PAID / fulfillType=STORE_VISIT）→ 券回写 fulfillOrderId。
 *
 * 幂等：同一用户+模板已有「占用中」活券（fulfillOrderId 非空且未过期）直接返回既有结果；
 * 超时关单退回的券（fulfillOrderId 已清）复用同一实例重新挂单，不重复占用限领额度。
 * 并发：pg_advisory_xact_lock(userId+templateId) 串行化同一用户的领取。
 */
@Injectable()
export class StoreCouponClaimService {
  private readonly logger = new Logger(StoreCouponClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
    private readonly bindingService: ChannelBindingService,
    private readonly orderNoService: OrderNoService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * 可领到店券列表（过滤已领满 perUserLimit）。
   * serviceItemId 有值时只查映射到该测肤到店项目的模板；无匹配返回空列表，由前端回落默认列表。
   */
  async listClaimableTemplates(userId: string, serviceItemId?: string) {
    const templates = await this.prisma.couponTemplate.findMany({
      where: {
        kind: 'STORE_VISIT',
        status: 'ACTIVE',
        deletedAt: null,
        ...(serviceItemId ? { serviceItemId } : {}),
      },
      orderBy: [{ sort: 'asc' }, { updatedAt: 'desc' }],
      include: {
        product: { select: { id: true, name: true, coverImage: true } },
      },
    });
    if (templates.length === 0) return [];

    const mine = await this.prisma.coupon.findMany({
      where: {
        claimedUserId: userId,
        templateId: { in: templates.map((t) => t.id) },
        // 已被占用的活券或已核销券才占额度；超时退回（fulfillOrderId 已清）的券可重新领取
        OR: [{ status: 'REDEEMED' }, { status: 'ISSUED', fulfillOrderId: { not: null } }],
      },
      select: { templateId: true },
    });
    const claimedMap = new Map<string, number>();
    for (const row of mine) {
      claimedMap.set(row.templateId, (claimedMap.get(row.templateId) ?? 0) + 1);
    }

    return templates
      .map((template) => {
        const claimedCount = claimedMap.get(template.id) ?? 0;
        const limit = template.perUserLimit > 0 ? template.perUserLimit : Number.POSITIVE_INFINITY;
        return {
          id: template.id,
          name: template.name,
          kind: template.kind,
          displayPriceFen: template.displayPriceFen,
          validDays: template.validDays,
          perUserLimit: template.perUserLimit,
          serviceItemId: template.serviceItemId,
          claimedCount,
          remaining: Number.isFinite(limit) ? Math.max(0, limit - claimedCount) : null,
          product: template.product,
        };
      })
      .filter((view) => view.remaining === null || view.remaining > 0);
  }

  /** 领取到店券（幂等） */
  async claim(userId: string, input: ClaimStoreCouponInput) {
    const template = await this.prisma.couponTemplate.findFirst({
      where: { id: input.templateId, kind: 'STORE_VISIT', status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        name: true,
        productId: true,
        validDays: true,
        perUserLimit: true,
        displayPriceFen: true,
        storeScopeType: true,
        storeScopeIds: true,
        serviceItemId: true,
      },
    });
    if (!template) {
      throw new BusinessException({
        message: '到店券模板不存在或已停用',
        errorCode: STORE_COUPON_ERRORS.TEMPLATE_NOT_FOUND,
      });
    }

    const store = await this.prisma.store.findFirst({
      where: { id: input.storeId, status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        name: true,
        address: true,
        externalId: true,
        dealer: { select: { externalId: true } },
      },
    });
    if (!store) {
      throw new BusinessException({
        message: '门店不存在或已停用',
        errorCode: STORE_COUPON_ERRORS.STORE_UNAVAILABLE,
      });
    }
    if (!this.isStoreInScope(template, store.id)) {
      throw new BusinessException({
        message: '该门店不在本券可领取范围内',
        errorCode: STORE_COUPON_ERRORS.STORE_OUT_OF_SCOPE,
      });
    }

    // 服务适用门店（P2）：模板关联服务项目且该服务配置了适用门店时，所选门店必须在其中；
    // 未配置适用门店保持原行为不限制。与 storeScopeIds 校验叠加生效。
    if (template.serviceItemId) {
      const applicableCount = await this.prisma.storeServiceItem.count({
        where: { serviceItemId: template.serviceItemId, status: 'ACTIVE' },
      });
      if (applicableCount > 0) {
        const link = await this.prisma.storeServiceItem.findFirst({
          where: {
            serviceItemId: template.serviceItemId,
            storeId: store.id,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (!link) {
          throw new BusinessException({
            message: '该门店不提供此服务项目',
            errorCode: STORE_COUPON_ERRORS.STORE_OUT_OF_SCOPE,
          });
        }
      }
    }

    const secret = this.requireSecret();
    const now = new Date();
    const limit = template.perUserLimit > 0 ? template.perUserLimit : Number.POSITIVE_INFINITY;

    let result: { couponId: string; orderId: string; created: boolean };
    try {
      result = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 同一用户+模板串行化：并发双领只有一笔能进入下面的幂等检查
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey(`${userId}:${template.id}`)})`;

        // ① 幂等：占用中的活券直接返回既有结果
        const live = await tx.coupon.findFirst({
          where: {
            claimedUserId: userId,
            templateId: template.id,
            status: 'ISSUED',
            fulfillOrderId: { not: null },
            expireAt: { gt: now },
          },
          select: { id: true, fulfillOrderId: true },
          orderBy: { createdAt: 'desc' },
        });
        if (live?.fulfillOrderId) {
          return { couponId: live.id, orderId: live.fulfillOrderId, created: false };
        }

        // ② 超时退回的券（fulfillOrderId 已清）：复用同一实例重新挂单，
        //    既满足「重新领取被幂等键放行」，也不重复占用限领额度
        const reusable = await tx.coupon.findFirst({
          where: {
            claimedUserId: userId,
            templateId: template.id,
            status: 'ISSUED',
            fulfillOrderId: null,
          },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        });
        if (!reusable) {
          const claimed = await tx.coupon.count({
            where: {
              claimedUserId: userId,
              templateId: template.id,
              status: { in: ['ISSUED', 'REDEEMED'] },
            },
          });
          if (claimed >= limit) {
            throw new BusinessException({
              message: '该到店券已达每人限领数量',
              errorCode: STORE_COUPON_ERRORS.LIMIT_REACHED,
            });
          }
        }

        // ③ 门店绑定槽位（已有 ACTIVE 门店不覆盖）
        await this.bindingService.ensureStoreSlot(tx, {
          userId,
          storeId: store.id,
          dealerExternalId: store.dealer?.externalId ?? null,
        });

        const expireAt = new Date(now.getTime() + template.validDays * DAY_MS);
        let couponId: string;
        if (reusable) {
          const attached = await tx.coupon.updateMany({
            where: { id: reusable.id, status: 'ISSUED', fulfillOrderId: null },
            data: { claimedStoreId: store.id, expireAt },
          });
          if (attached.count === 0) {
            throw new BusinessException({
              message: '领取状态已变化，请刷新后重试',
              errorCode: STORE_COUPON_ERRORS.CLAIM_CONFLICT,
            });
          }
          couponId = reusable.id;
        } else {
          const coupon = await tx.coupon.create({
            data: {
              token: randomBytes(16).toString('hex'),
              templateId: template.id,
              claimedUserId: userId,
              claimedStoreId: store.id,
              status: 'ISSUED',
              expireAt,
              issuedVia: 'STORE_CLAIM',
            },
            select: { id: true },
          });
          couponId = coupon.id;
        }

        // ④ 0 元到店单（照 COUPON_REDEEM 先例：建单即 PAID，不进支付/积分/成长值链路）
        const attribution = await resolveOrderAttributionSnapshot(tx, { userId, store });
        const orderNo = await this.orderNoService.generate();
        const order = await tx.order.create({
          data: {
            orderNo,
            source: 'STORE_COUPON',
            userId,
            productId: template.productId,
            discountCouponId: couponId,
            storeId: store.id,
            ...attribution,
            quantity: 1,
            unitPriceFen: 0,
            originalAmountFen: template.displayPriceFen,
            discountFen: template.displayPriceFen,
            totalAmountFen: 0,
            status: 'PAID',
            paidAt: now,
            fulfillType: 'STORE_VISIT',
            expireAt,
            metadata: {
              couponName: template.name,
              storeName: store.name,
              discountCouponId: couponId,
              fulfillType: 'STORE_VISIT',
            },
          },
          select: { id: true },
        });

        // ⑤ 券回写到店单（一券一单）
        await tx.coupon.update({
          where: { id: couponId },
          data: { fulfillOrderId: order.id },
        });

        return { couponId, orderId: order.id, created: true };
      });
    } catch (err) {
      if (err instanceof BusinessException) throw err;
      // 并发加好友/换绑先写 ACTIVE 等唯一约束冲突：事务已回滚，重试走幂等分支
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BusinessException({
          message: '领取状态已变化，请刷新后重试',
          errorCode: STORE_COUPON_ERRORS.CLAIM_CONFLICT,
        });
      }
      throw err;
    }

    const view = await this.buildClaimView(userId, result.couponId, result.orderId, secret);

    if (result.created) {
      this.logger.log(
        `到店券领取: user=${userId} template=${template.name} store=${store.name} order=${view.order.orderNo}`,
      );
      await this.eventService.emit({
        type: 'coupon.store_visit_claimed',
        userId,
        dedupeKey: `coupon-store-visit-claimed:${view.order.id}`,
        payload: {
          couponId: view.coupon.id,
          templateId: template.id,
          storeId: store.id,
          orderId: view.order.id,
          orderNo: view.order.orderNo,
          expireAt: view.coupon.expireAt,
        },
      });
    }

    return view;
  }

  /** 领取结果视图（幂等路径与首次领取共用） */
  private async buildClaimView(userId: string, couponId: string, orderId: string, secret: string) {
    const [coupon, order, binding] = await Promise.all([
      this.prisma.coupon.findUniqueOrThrow({
        where: { id: couponId },
        select: {
          id: true,
          status: true,
          expireAt: true,
          claimedStoreId: true,
          fulfillOrderId: true,
          template: { select: { id: true, name: true, displayPriceFen: true, validDays: true } },
        },
      }),
      this.prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: {
          id: true,
          orderNo: true,
          status: true,
          totalAmountFen: true,
          originalAmountFen: true,
          discountFen: true,
          fulfillType: true,
          expireAt: true,
          store: { select: { id: true, name: true, address: true } },
        },
      }),
      this.prisma.channelBinding.findFirst({
        where: { userId, status: 'ACTIVE' },
        select: { id: true, storeId: true, storeStaffId: true },
      }),
    ]);

    const code = await createStoreVisitToken(secret, order.orderNo);
    return {
      coupon: {
        id: coupon.id,
        status: coupon.status,
        expireAt: coupon.expireAt.toISOString(),
        claimedStoreId: coupon.claimedStoreId,
        fulfillOrderId: coupon.fulfillOrderId,
        template: coupon.template,
      },
      order: {
        id: order.id,
        orderNo: order.orderNo,
        status: order.status,
        totalAmountFen: order.totalAmountFen,
        originalAmountFen: order.originalAmountFen,
        discountFen: order.discountFen,
        fulfillType: order.fulfillType,
        expireAt: order.expireAt?.toISOString() ?? null,
      },
      store: order.store,
      code,
      binding: binding ?? null,
    };
  }

  private isStoreInScope(
    template: { storeScopeType: string; storeScopeIds: Prisma.JsonValue | null },
    storeId: string,
  ): boolean {
    if (template.storeScopeType !== 'LIST') return true;
    if (!Array.isArray(template.storeScopeIds)) return false;
    return template.storeScopeIds.includes(storeId);
  }

  private requireSecret(): string {
    const secret = this.settings.get(STORE_VISIT_CODE_SECRET_KEY);
    if (!secret) {
      throw new BusinessException({
        message: '到店券码密钥未配置，请联系管理员',
        errorCode: STORE_COUPON_ERRORS.SECRET_MISSING,
        statusCode: 503,
      });
    }
    return secret;
  }
}
